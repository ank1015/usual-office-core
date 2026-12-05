use usual_sheets::{
    ColumnType, DropdownOption, InsertShift, MergeHow, Op, Range, TableStyle, TableView, Workbook,
};

use super::{SHEET, apply, filled, range, refused, round_trips};

fn add(id: &str, range: Range, name: &str, has_header: bool) -> Op {
    Op::AddTable {
        sheet: SHEET.into(),
        id: id.into(),
        range,
        name: name.into(),
        has_header,
    }
}

fn names(table: &TableView) -> Vec<&str> {
    table.columns.iter().map(|c| c.name.as_str()).collect()
}

fn table(workbook: &Workbook, index: usize) -> TableView {
    workbook.tables(SHEET).unwrap().swap_remove(index)
}

fn people() -> Workbook {
    let mut workbook = filled(&[
        &["Name", "Age", "", "Name"],
        &["Ana", "31", "x", "a"],
        &["Ben", "42", "y", "b"],
    ]);
    apply(&mut workbook, add("t1", range(0, 0, 2, 3), "People", true));
    workbook
}

#[test]
fn a_tables_header_cells_name_its_columns() {
    let mut workbook = people();
    let people = table(&workbook, 0);
    assert_eq!(people.id, "t1");
    assert_eq!(people.name, "People");
    assert_eq!(people.range, range(0, 0, 2, 3));
    assert!(people.has_header);
    assert_eq!(names(&people), ["Name", "Age", "Column 3", "Name 2"]);
    assert!(
        people
            .columns
            .iter()
            .all(|c| c.column_type == ColumnType::Auto)
    );
    assert_eq!(people.style, TableStyle::default());
    // Editing a header cell renames its column.
    apply(&mut workbook, super::set(SHEET, 0, 2, "Tag"));
    assert_eq!(
        names(&table(&workbook, 0)),
        ["Name", "Age", "Tag", "Name 2"]
    );
}

#[test]
fn a_table_without_a_header_keeps_its_column_names() {
    let mut workbook = filled(&[&["Ana", "31"]]);
    apply(&mut workbook, add("t", range(0, 0, 1, 1), "Raw", false));
    assert_eq!(names(&table(&workbook, 0)), ["Column 1", "Column 2"]);
    apply(
        &mut workbook,
        Op::SetTableColumn {
            table: "t".into(),
            column: 1,
            name: Some("Age".into()),
            column_type: Some(ColumnType::Number),
        },
    );
    let raw = table(&workbook, 0);
    assert_eq!(names(&raw), ["Column 1", "Age"]);
    assert_eq!(raw.columns[1].column_type, ColumnType::Number);
    // The cells are not touched.
    assert_eq!(super::inputs(&workbook, SHEET).len(), 2);
}

#[test]
fn naming_a_column_of_a_table_with_a_header_types_the_name_in_its_header_cell() {
    let mut workbook = people();
    let dropdown = ColumnType::Dropdown {
        options: vec![
            DropdownOption {
                value: "x".into(),
                color: Some("#FFCC00".into()),
            },
            DropdownOption {
                value: "y".into(),
                color: None,
            },
        ],
    };
    apply(
        &mut workbook,
        Op::SetTableColumn {
            table: "t1".into(),
            column: 2,
            name: Some("Tag".into()),
            column_type: Some(dropdown),
        },
    );
    assert_eq!(workbook.cell(SHEET, 0, 2).unwrap().unwrap().input, "Tag");
    let people = table(&workbook, 0);
    assert_eq!(people.columns[2].name, "Tag");
    let ColumnType::Dropdown { options } = &people.columns[2].column_type else {
        panic!("a dropdown");
    };
    assert_eq!(options[0].color.as_deref(), Some("#ffcc00"));
    // Only the type: the name stays.
    apply(
        &mut workbook,
        Op::SetTableColumn {
            table: "t1".into(),
            column: 1,
            name: None,
            column_type: Some(ColumnType::Checkbox),
        },
    );
    assert_eq!(table(&workbook, 0).columns[1].name, "Age");
}

#[test]
fn a_table_is_renamed_restyled_resized_and_turned_back_into_a_range() {
    let mut workbook = people();
    apply(
        &mut workbook,
        Op::RenameTable {
            table: "t1".into(),
            name: "Staff".into(),
        },
    );
    // Its own name, in another case, is free to it.
    apply(
        &mut workbook,
        Op::RenameTable {
            table: "t1".into(),
            name: "STAFF".into(),
        },
    );
    apply(
        &mut workbook,
        Op::SetTableStyle {
            table: "t1".into(),
            style: TableStyle {
                color: Some("#3366CC".into()),
                ..TableStyle::default()
            },
        },
    );
    apply(
        &mut workbook,
        Op::SetTableColumn {
            table: "t1".into(),
            column: 1,
            name: None,
            column_type: Some(ColumnType::Number),
        },
    );
    apply(
        &mut workbook,
        Op::ResizeTable {
            table: "t1".into(),
            range: range(0, 1, 5, 4),
        },
    );
    let staff = table(&workbook, 0);
    assert_eq!(staff.name, "STAFF");
    assert_eq!(staff.style.color.as_deref(), Some("#3366cc"));
    assert_eq!(staff.range, range(0, 1, 5, 4));
    assert_eq!(names(&staff), ["Age", "Column 2", "Name", "Column 4"]);
    assert_eq!(staff.columns[0].column_type, ColumnType::Number);
    apply(
        &mut workbook,
        Op::RemoveTable {
            table: "t1".into(),
            convert_references: None,
        },
    );
    assert!(workbook.tables(SHEET).unwrap().is_empty());
    assert_eq!(super::inputs(&workbook, SHEET).len(), 11);
}

#[test]
fn tables_that_are_not_valid_are_refused() {
    let mut workbook = people();
    apply(
        &mut workbook,
        Op::AddSheet {
            id: "two".into(),
            name: "Two".into(),
        },
    );
    apply(
        &mut workbook,
        Op::Merge {
            sheet: SHEET.into(),
            range: range(10, 0, 10, 1),
            how: MergeHow::All,
        },
    );
    let on_two = Op::AddTable {
        sheet: "two".into(),
        id: "t2".into(),
        range: range(0, 0, 1, 1),
        name: "people".into(),
        has_header: true,
    };
    for (op, code) in [
        (add("t1", range(5, 0, 6, 0), "Other", true), "duplicate_id"),
        (add("", range(5, 0, 6, 0), "Other", true), "invalid_id"),
        // Names are unique in the workbook, without case.
        (on_two, "duplicate_table_name"),
        (
            add("t2", range(5, 0, 6, 0), "My table", true),
            "invalid_table_name",
        ),
        (
            add("t2", range(5, 0, 6, 0), "B2", true),
            "invalid_table_name",
        ),
        (
            add("t2", range(5, 0, 6, 0), "R1C1", true),
            "invalid_table_name",
        ),
        (add("t2", range(2, 3, 6, 5), "Other", true), "invalid_table"),
        (
            add("t2", range(9, 0, 11, 0), "Other", true),
            "invalid_table",
        ),
        (
            add("t2", range(5, 0, usual_sheets::MAX_ROWS, 0), "Other", true),
            "out_of_bounds",
        ),
        (add("t2", range(6, 0, 5, 0), "Other", true), "out_of_bounds"),
        (
            Op::RenameTable {
                table: "nope".into(),
                name: "X".into(),
            },
            "unknown_object",
        ),
        (
            Op::RenameTable {
                table: "t1".into(),
                name: "1st".into(),
            },
            "invalid_table_name",
        ),
        (
            Op::ResizeTable {
                table: "t1".into(),
                range: range(0, 0, 10, 0),
            },
            "invalid_table",
        ),
        // Cells in a table are not merged.
        (
            Op::Merge {
                sheet: SHEET.into(),
                range: range(2, 3, 3, 3),
                how: MergeHow::All,
            },
            "invalid_table",
        ),
        (
            Op::RemoveTable {
                table: "nope".into(),
                convert_references: None,
            },
            "unknown_object",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
}

#[test]
fn columns_and_styles_that_are_not_valid_are_refused() {
    let mut workbook = people();
    let column = |column, name: Option<&str>, column_type| Op::SetTableColumn {
        table: "t1".into(),
        column,
        name: name.map(Into::into),
        column_type,
    };
    for (op, code) in [
        (column(4, Some("E"), None), "invalid_table"),
        (column(0, Some("age"), None), "invalid_table"),
        (column(0, Some(" "), None), "invalid_table"),
        (
            column(
                0,
                None,
                Some(ColumnType::Dropdown {
                    options: vec![
                        DropdownOption {
                            value: "a".into(),
                            color: None,
                        },
                        DropdownOption {
                            value: "a".into(),
                            color: None,
                        },
                    ],
                }),
            ),
            "invalid_table",
        ),
        (
            column(
                0,
                None,
                Some(ColumnType::Dropdown {
                    options: vec![DropdownOption {
                        value: "a".into(),
                        color: Some("blue".into()),
                    }],
                }),
            ),
            "invalid_format",
        ),
        (
            Op::SetTableStyle {
                table: "t1".into(),
                style: TableStyle {
                    color: Some("#12345".into()),
                    ..TableStyle::default()
                },
            },
            "invalid_format",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
}

#[test]
fn a_table_grows_with_rows_and_columns_inserted_inside_it_and_moves_with_those_before_it() {
    let mut workbook = people();
    apply(
        &mut workbook,
        Op::SetTableColumn {
            table: "t1".into(),
            column: 1,
            name: None,
            column_type: Some(ColumnType::Number),
        },
    );
    apply(
        &mut workbook,
        Op::InsertRows {
            sheet: SHEET.into(),
            at: 0,
            count: 1,
        },
    );
    apply(
        &mut workbook,
        Op::InsertRows {
            sheet: SHEET.into(),
            at: 2,
            count: 2,
        },
    );
    apply(
        &mut workbook,
        Op::InsertColumns {
            sheet: SHEET.into(),
            at: 1,
            count: 1,
        },
    );
    let people = table(&workbook, 0);
    assert_eq!(people.range, range(1, 0, 5, 4));
    assert_eq!(
        names(&people),
        ["Name", "Column 2", "Age", "Column 4", "Name 2"]
    );
    assert_eq!(people.columns[2].column_type, ColumnType::Number);
    apply(
        &mut workbook,
        Op::DeleteColumns {
            sheet: SHEET.into(),
            start: 0,
            end: 1,
        },
    );
    let people = table(&workbook, 0);
    assert_eq!(people.range, range(1, 0, 5, 2));
    assert_eq!(names(&people), ["Age", "Column 2", "Name"]);
    assert_eq!(people.columns[0].column_type, ColumnType::Number);
    // Deleting all of its rows deletes it.
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 0,
            end: 10,
        },
    );
    assert!(workbook.tables(SHEET).unwrap().is_empty());
}

#[test]
fn a_headerless_table_names_inserted_columns_freely() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, add("t", range(0, 0, 1, 1), "Raw", false));
    apply(
        &mut workbook,
        Op::InsertColumns {
            sheet: SHEET.into(),
            at: 1,
            count: 2,
        },
    );
    assert_eq!(
        names(&table(&workbook, 0)),
        ["Column 1", "Column 3", "Column 4", "Column 2"]
    );
}

#[test]
fn cells_inserted_or_deleted_through_part_of_a_table_are_refused() {
    let mut workbook = people();
    for (op, code) in [
        (
            Op::InsertCells {
                sheet: SHEET.into(),
                range: range(0, 0, 0, 0),
                shift: InsertShift::Down,
            },
            "invalid_table",
        ),
        (
            Op::DeleteCells {
                sheet: SHEET.into(),
                range: range(1, 1, 1, 1),
                shift: usual_sheets::DeleteShift::Left,
            },
            "invalid_table",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
    // Through all of its columns, or beside it, they are not.
    apply(
        &mut workbook,
        Op::InsertCells {
            sheet: SHEET.into(),
            range: range(0, 0, 0, 3),
            shift: InsertShift::Down,
        },
    );
    assert_eq!(table(&workbook, 0).range, range(1, 0, 3, 3));
    apply(
        &mut workbook,
        Op::InsertCells {
            sheet: SHEET.into(),
            range: range(0, 5, 9, 5),
            shift: InsertShift::Down,
        },
    );
    assert_eq!(table(&workbook, 0).range, range(1, 0, 3, 3));
}

#[test]
fn a_table_pushed_past_the_grid_is_refused() {
    let last = usual_sheets::MAX_ROWS - 1;
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        add("t", range(last - 1, 0, last, 1), "End", true),
    );
    refused(
        &mut workbook,
        Op::InsertCells {
            sheet: SHEET.into(),
            range: range(0, 0, 0, 1),
            shift: InsertShift::Down,
        },
        "cells_off_sheet",
    );
}

#[test]
fn tables_go_with_their_sheet_and_copies_get_derived_ids_and_free_names() {
    let mut workbook = people();
    apply(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: SHEET.into(),
            id: "s2".into(),
        },
    );
    let copy = &workbook.tables("s2").unwrap()[0];
    assert_eq!(copy.id, "s2:t1");
    assert_eq!(copy.name, "People_2");
    apply(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: SHEET.into(),
            id: "s3".into(),
        },
    );
    assert_eq!(workbook.tables("s3").unwrap()[0].name, "People_3");
    round_trips(&workbook);
    apply(&mut workbook, Op::RemoveSheet { sheet: "s2".into() });
    apply(
        &mut workbook,
        Op::RenameTable {
            table: "t1".into(),
            name: "people_2".into(),
        },
    );
}

#[test]
fn tables_are_kept_in_the_file() {
    let mut workbook = people();
    apply(&mut workbook, add("raw", range(10, 0, 12, 1), "Raw", false));
    apply(
        &mut workbook,
        Op::SetTableColumn {
            table: "raw".into(),
            column: 0,
            name: Some("Key".into()),
            column_type: Some(ColumnType::Dropdown {
                options: vec![DropdownOption {
                    value: "k".into(),
                    color: Some("#00aa00".into()),
                }],
            }),
        },
    );
    apply(
        &mut workbook,
        Op::SetTableStyle {
            table: "t1".into(),
            style: TableStyle {
                color: Some("#123456".into()),
                ..TableStyle::default()
            },
        },
    );
    round_trips(&workbook);
}

#[test]
fn column_types_cross_as_json_tagged_by_type() {
    let op: Op = serde_json::from_str(
        r##"{"type":"setTableColumn","table":"t1","column":2,"columnType":{"type":"dropdown","options":[{"value":"x","color":"#ff0000"},{"value":"y"}]}}"##,
    )
    .unwrap();
    let mut workbook = people();
    apply(&mut workbook, op);
    let json = serde_json::to_value(workbook.tables(SHEET).unwrap()).unwrap();
    assert_eq!(json[0]["columns"][2]["columnType"]["type"], "dropdown");
    assert_eq!(
        json[0]["columns"][0]["columnType"],
        serde_json::json!({"type": "auto"})
    );
    assert_eq!(json[0]["hasHeader"], true);
}
