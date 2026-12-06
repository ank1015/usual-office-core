//! Table references in formulas (`Table1[Column]` and the rest), and `HYPERLINK`'s links.

mod common;

use common::*;
use usual_sheets::{CellLink, CellRef, Op, Range, Value, Workbook};

fn range(text: &str) -> Range {
    let (a, b) = text.split_once(':').unwrap();
    let (a, b) = (CellRef::from_a1(a).unwrap(), CellRef::from_a1(b).unwrap());
    Range {
        start_row: a.row,
        start_col: a.col,
        end_row: b.row,
        end_col: b.col,
    }
}

fn input(workbook: &Workbook, address: &str) -> String {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    workbook.cell(FIRST, row, col).unwrap().unwrap().input
}

/// A sheet with a table `Sales` over A1:C4: a header, then three rows.
fn sales() -> Workbook {
    let mut workbook = book(&[
        ("A1", "Region"),
        ("B1", "Units"),
        ("C1", "Unit price"),
        ("A2", "east"),
        ("B2", "10"),
        ("C2", "2"),
        ("A3", "west"),
        ("B3", "20"),
        ("C3", "3"),
        ("A4", "east"),
        ("B4", "30"),
        ("C4", "4"),
    ]);
    workbook
        .apply(Op::AddTable {
            sheet: FIRST.into(),
            id: "t1".into(),
            range: range("A1:C4"),
            name: "Sales".into(),
            has_header: true,
        })
        .unwrap();
    workbook
}

#[test]
fn table_references_name_parts_of_a_table() {
    let mut workbook = sales();
    for (formula, expected) in [
        ("=SUM(Sales[Units])", n(60.0)),
        ("=sum(sales[UNITS])", n(60.0)),
        ("=ROWS(Sales)", n(3.0)),
        ("=COLUMNS(Sales)", n(3.0)),
        ("=ROWS(Sales[#All])", n(4.0)),
        ("=ROWS(Sales[#Data])", n(3.0)),
        ("=Sales[#Totals]", REF),
        ("=SUM(Sales[[#Totals],[Units]])", REF),
        ("=INDEX(Sales[#Headers], 1, 2)", t("Units")),
        (
            "=INDEX(Sales[[#Headers],[Unit price]], 1, 1)",
            t("Unit price"),
        ),
        ("=SUM(Sales[[Units]:[Unit price]])", n(69.0)),
        ("=SUMIF(Sales[Region], \"east\", Sales[Units])", n(40.0)),
        ("=SUMPRODUCT(Sales[Units], Sales[Unit price])", n(200.0)),
        ("=COUNTA(Sales[[#All],[Region]])", n(4.0)),
        ("=SUM(Sales[Nope])", REF),
        ("=SUM(Nowhere[Units])", NAME),
        ("=Nowhere", NAME),
    ] {
        set(&mut workbook, "F1", formula);
        assert_eq!(value(&workbook, "F1"), expected, "{formula}");
    }
}

#[test]
fn this_row_takes_the_formulas_own_row() {
    let mut workbook = sales();
    set(&mut workbook, "D2", "=Sales[@Units]*Sales[@[Unit price]]");
    set(&mut workbook, "D3", "=Sales[@Units]*Sales[@[Unit price]]");
    set(&mut workbook, "D6", "=Sales[@Units]");
    assert_eq!(value(&workbook, "D2"), n(20.0));
    assert_eq!(value(&workbook, "D3"), n(60.0));
    assert_eq!(value(&workbook, "D6"), VALUE);
}

#[test]
fn this_row_without_a_tables_name_is_the_formulas_own_table() {
    let mut workbook = sales();
    workbook
        .apply(Op::ResizeTable {
            table: "t1".into(),
            range: range("A1:D4"),
        })
        .unwrap();
    set(&mut workbook, "D2", "=[@Units]*[@[Unit price]]");
    set(&mut workbook, "D3", "=[@Units]*[@[Unit price]]");
    set(&mut workbook, "F2", "=[@Units]");
    assert_eq!(value(&workbook, "D2"), n(20.0));
    assert_eq!(value(&workbook, "D3"), n(60.0));
    // Outside a table, it names none.
    assert_eq!(value(&workbook, "F2"), REF);
    // Renaming the column rewrites it, still without the table's name.
    set(&mut workbook, "C1", "Price");
    assert_eq!(input(&workbook, "D2"), "=[@Units]*[@Price]");
    assert_eq!(value(&workbook, "D2"), n(20.0));
}

#[test]
fn table_references_follow_the_table_as_it_changes() {
    let mut workbook = sales();
    set(&mut workbook, "F1", "=SUM(Sales[Units])");
    set(&mut workbook, "B3", "25");
    assert_eq!(value(&workbook, "F1"), n(65.0));
    // Grown by a row, the table's column takes it in.
    set(&mut workbook, "B5", "100");
    assert_eq!(value(&workbook, "F1"), n(65.0));
    workbook
        .apply(Op::ResizeTable {
            table: "t1".into(),
            range: range("A1:C5"),
        })
        .unwrap();
    assert_eq!(value(&workbook, "F1"), n(165.0));
    // Removed, the name is no table's.
    workbook
        .apply(Op::RemoveTable {
            table: "t1".into(),
            convert_references: None,
        })
        .unwrap();
    assert_eq!(value(&workbook, "F1"), NAME);
}

#[test]
fn renaming_a_table_or_a_column_rewrites_the_references() {
    let mut workbook = sales();
    set(&mut workbook, "F1", "=SUM(Sales[Units])+ROWS(Sales)");
    set(&mut workbook, "F2", "=Sales[@[Unit price]]");
    set(&mut workbook, "F3", "=SUM(Other[Units])");
    workbook
        .apply(Op::RenameTable {
            table: "t1".into(),
            name: "Orders".into(),
        })
        .unwrap();
    assert_eq!(input(&workbook, "F1"), "=SUM(Orders[Units])+ROWS(Orders)");
    assert_eq!(input(&workbook, "F3"), "=SUM(Other[Units])");
    assert_eq!(value(&workbook, "F1"), n(63.0));
    // A header cell names its column: typing a new name renames it.
    set(&mut workbook, "B1", "Qty");
    assert_eq!(input(&workbook, "F1"), "=SUM(Orders[Qty])+ROWS(Orders)");
    assert_eq!(value(&workbook, "F1"), n(63.0));
    set(&mut workbook, "C1", "Price");
    assert_eq!(input(&workbook, "F2"), "=Orders[@Price]");
    assert_eq!(value(&workbook, "F2"), n(2.0));
}

#[test]
fn hyperlink_shows_its_label_and_makes_the_cell_a_link() {
    let mut workbook = book(&[
        ("A1", "=HYPERLINK(\"https://example.com\", \"Example\")"),
        ("A2", "=HYPERLINK(\"https://example.com/b\")"),
        ("A3", "=HYPERLINK(\"javascript:alert(1)\", \"x\")"),
        ("A4", "=HYPERLINK(\"https://example.com\", 42)"),
    ]);
    assert_eq!(value(&workbook, "A1"), t("Example"));
    assert_eq!(value(&workbook, "A2"), t("https://example.com/b"));
    assert_eq!(value(&workbook, "A3"), t("x"));
    assert_eq!(value(&workbook, "A4"), n(42.0));
    let link = |row, url: &str| CellLink {
        row,
        col: 0,
        url: url.into(),
    };
    assert_eq!(
        workbook.links(FIRST).unwrap(),
        [
            link(0, "https://example.com"),
            link(1, "https://example.com/b"),
            link(3, "https://example.com"),
        ]
    );
    // A link set on the cell wins; the formula's goes with the formula.
    workbook
        .apply(Op::SetLink {
            sheet: FIRST.into(),
            row: 0,
            col: 0,
            url: Some("https://other.example".into()),
            text: None,
        })
        .unwrap();
    set(&mut workbook, "A2", "plain");
    assert_eq!(
        workbook.links(FIRST).unwrap(),
        [
            link(0, "https://other.example"),
            link(3, "https://example.com")
        ]
    );
    assert_eq!(value(&workbook, "A2"), t("plain"));
    let _ = Value::Empty;
}

// SHEETS-FORMULA-015: the data reference excludes totals, and all SUBTOTAL families
// ignore filtered rows even when the filter is in another column.
#[test]
fn filtered_subtotals_and_table_data_survive_reopen() {
    let mut w = sales();
    w.apply(Op::ResizeTable {
        table: "t1".into(),
        range: range("A1:C5"),
    })
    .unwrap();
    w.apply(Op::SetTableStyle {
        table: "t1".into(),
        style: usual_sheets::TableStyle {
            total_row: Some(true),
            ..Default::default()
        },
    })
    .unwrap();
    set(&mut w, "B5", "=SUBTOTAL(109,Sales[Units])");
    set(&mut w, "D1", "=SUBTOTAL(9,B2:B5)");
    set(&mut w, "D2", "=SUM(Sales[[#Totals],[Units]])");
    w.apply(Op::SetFilter {
        sheet: FIRST.into(),
        range: Some(range("A1:C4")),
    })
    .unwrap();
    w.apply(Op::SetFilterCriteria {
        sheet: FIRST.into(),
        column: 0,
        criteria: Some(usual_sheets::FilterCriteria {
            hidden_values: vec!["west".into()],
            ..Default::default()
        }),
    })
    .unwrap();
    for book in [
        &w,
        &usual_sheets::file::from_json(&usual_sheets::file::to_json(&w)).unwrap(),
        &usual_sheets::xlsx::read(&usual_sheets::xlsx::write(&w).unwrap().0)
            .unwrap()
            .0,
    ] {
        for address in ["D1", "D2", "B5"] {
            assert_eq!(value(book, address), n(40.0), "{address}");
        }
    }
    set(&mut w, "A3", "east");
    assert_eq!(value(&w, "D2"), n(60.0));
}

#[test]
fn typing_a_duplicate_header_gives_the_edited_column_a_unique_name() {
    // SHEETS-HOME-002
    let mut workbook = sales();
    set(&mut workbook, "F1", "=SUM(Sales[Unit price])");
    set(&mut workbook, "C1", "Units");
    assert_eq!(input(&workbook, "C1"), "Units2");
    assert_eq!(input(&workbook, "F1"), "=SUM(Sales[Units2])");
    assert_eq!(value(&workbook, "F1"), n(9.0));
}

#[test]
fn converting_a_table_rewrites_local_and_remote_references_and_undoes_the_filter() {
    // SHEETS-HOME-002, SHEETS-FORMULA-015
    let mut workbook = sales();
    let area = range("A1:C4");
    workbook
        .apply(Op::SetFilter {
            sheet: FIRST.into(),
            range: Some(area),
        })
        .unwrap();
    set(&mut workbook, "C2", "=[@Units]*2");
    set(&mut workbook, "F1", "=SUM(Sales[Units])");
    workbook
        .apply(Op::AddSheet {
            id: "other".into(),
            name: "Other".into(),
        })
        .unwrap();
    set_on(&mut workbook, "other", "A1", "=SUM(Sales[Units])");
    let before = usual_sheets::file::to_json(&workbook);
    let change = workbook
        .apply_ops_with_reverse(vec![Op::RemoveTable {
            table: "t1".into(),
            convert_references: Some(true),
        }])
        .unwrap();
    assert!(workbook.filter(FIRST).unwrap().is_none());
    assert_eq!(input(&workbook, "C2"), "=B2*2");
    assert_eq!(input(&workbook, "F1"), "=SUM($B$2:$B$4)");
    assert_eq!(
        workbook.cell("other", 0, 0).unwrap().unwrap().input,
        "=SUM('Sheet1'!$B$2:$B$4)"
    );
    assert_eq!(value(&workbook, "F1"), n(60.0));
    workbook.apply_ops_with_reverse(change.reverse).unwrap();
    assert_eq!(usual_sheets::file::to_json(&workbook), before);
}

#[test]
fn a_table_column_rename_leaves_lambda_parameters_alone() {
    let mut workbook = sales();
    let formula = "=LAMBDA([Units],IF(ISOMITTED(Units),4,Units))()+SUM(Sales[Units])";
    set(&mut workbook, "C2", formula);
    assert_eq!(value(&workbook, "C2"), n(64.0));

    set(&mut workbook, "B1", "Quantity");
    assert_eq!(
        input(&workbook, "C2"),
        formula.replace("Sales[Units]", "Sales[Quantity]")
    );
    assert_eq!(value(&workbook, "C2"), n(64.0));
}
