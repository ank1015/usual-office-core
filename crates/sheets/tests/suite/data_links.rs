//! Data links (spec/links/links.md): sheets as sources (LINK-SHEET-001), hidden link names
//! (LINK-ANCHOR-001), documents' anchors in formulas (LINK-SHEET-002) and links in .xlsx
//! (LINK-SHEET-006).

#![allow(clippy::unnecessary_wraps)]

use super::common;

use common::{FIRST, book, set, set_on, value};
use usual_sheets::{
    Change, DataLink, DefinedName, FilterCriteria, FormatPatch, FormulaError, LinkAddress,
    LinkCell, LinkColumn, LinkError, LinkParagraph, LinkReference, LinkScalar, LinkValue,
    NumberFormat, NumberFormatKind, Op, Range, TableStyle, Value, Workbook, file, xlsx,
};

fn range(address: &str) -> Range {
    usual_sheets::parse_range(address).unwrap()
}

fn at(address: &str) -> LinkAddress {
    LinkAddress::Range {
        range: address.into(),
    }
}

fn anchor(id: &str) -> LinkAddress {
    LinkAddress::Anchor { anchor: id.into() }
}

fn currency(workbook: &mut Workbook, address: &str) {
    workbook
        .apply(Op::SetFormat {
            sheet: FIRST.into(),
            range: range(address),
            format: Box::new(FormatPatch {
                number_format: Change::Set(NumberFormat {
                    kind: NumberFormatKind::Currency,
                    pattern: None,
                }),
                ..FormatPatch::default()
            }),
        })
        .unwrap();
}

fn cell(text: &str, value: Option<LinkScalar>) -> LinkCell {
    LinkCell {
        text: text.into(),
        value,
    }
}

fn num(n: f64) -> Option<LinkScalar> {
    Some(LinkScalar::Number(n))
}

fn text(t: &str) -> Option<LinkScalar> {
    Some(LinkScalar::String(t.into()))
}

fn columns(names: &[&str]) -> Vec<LinkColumn> {
    names
        .iter()
        .map(|n| LinkColumn { name: (*n).into() })
        .collect()
}

fn name(id: &str, name: &str, refers_to: &str) -> Op {
    Op::SetDefinedName {
        definition: Box::new(DefinedName {
            id: id.into(),
            name: name.into(),
            sheet: FIRST.into(),
            refers_to: refers_to.into(),
            comment: None,
            scope: None,
            anchor: None,
        }),
    }
}

#[test]
fn link_sheet_001_one_cell_gives_its_value_format_and_text() {
    let mut workbook = book(&[("B4", "1200"), ("C4", "=1/0"), ("D4", "hello")]);
    currency(&mut workbook, "B4");
    let LinkValue::Value {
        value,
        format,
        text: shown,
    } = workbook.link_value(FIRST, &at("B4")).unwrap()
    else {
        panic!("a cell gives a value");
    };
    assert_eq!(value, LinkScalar::Number(1200.0));
    assert!(format.is_some_and(|f| f.contains('$')));
    assert_eq!(shown.as_deref(), Some("$1,200.00"));
    assert_eq!(
        workbook.link_value(FIRST, &at("C4")).unwrap(),
        LinkValue::Value {
            value: LinkScalar::String("#DIV/0!".into()),
            format: None,
            text: Some("#DIV/0!".into()),
        }
    );
    assert_eq!(
        workbook.link_value(FIRST, &at("E9")).unwrap(),
        LinkValue::Value {
            value: LinkScalar::String(String::new()),
            format: None,
            text: Some(String::new()),
        }
    );
    assert_eq!(
        workbook.link_value("nowhere", &at("A1")),
        Err(LinkError::MissingAddress)
    );
    assert_eq!(
        workbook.link_value(FIRST, &anchor("gone")),
        Err(LinkError::MissingAddress)
    );
}

#[test]
fn link_sheet_001_a_range_leaves_out_hidden_and_filtered_rows_and_merged_cells() {
    let mut workbook = book(&[
        ("A1", "Region"),
        ("B1", "Sales"),
        ("C1", "Note"),
        ("A2", "East"),
        ("B2", "120"),
        ("A3", "West"),
        ("B3", "80"),
        ("A4", "North"),
        ("B4", "50"),
        ("A5", "South"),
        ("B5", "70"),
    ]);
    // C is hidden, row 3 is hidden, and a filter hides North.
    workbook
        .apply(Op::HideColumns {
            sheet: FIRST.into(),
            start: 2,
            end: 2,
        })
        .unwrap();
    workbook
        .apply(Op::HideRows {
            sheet: FIRST.into(),
            start: 2,
            end: 2,
        })
        .unwrap();
    workbook
        .apply(Op::SetFilter {
            sheet: FIRST.into(),
            range: Some(range("A1:C5")),
        })
        .unwrap();
    workbook
        .apply(Op::SetFilterCriteria {
            sheet: FIRST.into(),
            column: 0,
            criteria: Some(FilterCriteria {
                hidden_values: vec!["North".into()],
                ..FilterCriteria::default()
            }),
        })
        .unwrap();
    workbook
        .apply(Op::Merge {
            sheet: FIRST.into(),
            range: range("A5:B5"),
            how: usual_sheets::MergeHow::All,
        })
        .unwrap();
    assert_eq!(
        workbook.link_value(FIRST, &at("A1:C5")).unwrap(),
        LinkValue::Table {
            header: Some(false),
            columns: columns(&["Column 1", "Column 2"]),
            rows: vec![
                vec![cell("Region", text("Region")), cell("Sales", text("Sales"))],
                vec![cell("East", text("East")), cell("120", num(120.0))],
                vec![cell("South", text("South")), cell("", None)],
            ],
        }
    );
}

#[test]
fn link_sheet_001_names_and_tables_give_their_cells() {
    let mut workbook = book(&[
        ("A1", "Region"),
        ("B1", "Sales"),
        ("A2", "East"),
        ("B2", "120"),
        ("A3", "West"),
        ("B3", "80"),
        ("D1", "42"),
    ]);
    workbook
        .apply(name("n1", "Answer", "=Sheet1!$D$1"))
        .unwrap();
    workbook
        .apply(name("n2", "Regions", "=Sheet1!$A$2:$A$3"))
        .unwrap();
    assert!(matches!(
        workbook.link_value(FIRST, &anchor("n1")).unwrap(),
        LinkValue::Value {
            value: LinkScalar::Number(42.0),
            ..
        }
    ));
    assert_eq!(
        workbook.link_value(FIRST, &anchor("n2")).unwrap(),
        LinkValue::Table {
            header: Some(false),
            columns: columns(&["Column 1"]),
            rows: vec![
                vec![cell("East", text("East"))],
                vec![cell("West", text("West"))]
            ],
        }
    );
    workbook
        .apply(Op::AddTable {
            sheet: FIRST.into(),
            id: "t1".into(),
            range: range("A1:B4"),
            name: "Sales".into(),
            has_header: true,
        })
        .unwrap();
    workbook
        .apply(Op::SetTableStyle {
            table: "t1".into(),
            style: TableStyle {
                total_row: Some(true),
                ..TableStyle::default()
            },
        })
        .unwrap();
    let LinkValue::Table {
        header,
        columns: c,
        rows,
    } = workbook.link_value(FIRST, &anchor("t1")).unwrap()
    else {
        panic!("a table gives a table");
    };
    // A Sheet Table's names are its header row.
    assert_eq!(header, Some(true));
    assert_eq!(c, columns(&["Region", "Sales"]));
    // The data rows, then the totals row when it is shown.
    assert_eq!(rows.len(), 3);
    assert_eq!(
        rows[0],
        vec![cell("East", text("East")), cell("120", num(120.0))]
    );
    let sources = workbook.link_sources(FIRST).unwrap();
    let listed: Vec<_> = sources
        .iter()
        .map(|s| (s.name.as_str(), s.kind.as_str()))
        .collect();
    assert_eq!(
        listed,
        [("Sales", "Table"), ("Answer", "Name"), ("Regions", "Name")]
    );
    assert_eq!(
        workbook.link_anchor_at(FIRST, range("A1:B4")).unwrap(),
        Some("t1".into())
    );
    assert_eq!(
        workbook.link_anchor_at(FIRST, range("D1")).unwrap(),
        Some("n1".into())
    );
}

#[test]
fn link_anchor_001_hidden_link_names_are_listed_nowhere_and_move_with_rows() {
    let mut workbook = book(&[("B4", "1"), ("C5", "2")]);
    assert_eq!(workbook.next_link_name(), "_Link1");
    workbook
        .apply(name("h1", &workbook.next_link_name(), "=Sheet1!$B$4:$C$5"))
        .unwrap();
    assert_eq!(workbook.next_link_name(), "_Link2");
    assert!(usual_sheets::is_link_name("_Link1"));
    assert!(workbook.link_sources(FIRST).unwrap().is_empty());
    assert_eq!(
        workbook.link_anchor_at(FIRST, range("B4:C5")).unwrap(),
        Some("h1".into())
    );
    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 0,
            count: 2,
        })
        .unwrap();
    workbook
        .apply(Op::InsertColumns {
            sheet: FIRST.into(),
            at: 0,
            count: 1,
        })
        .unwrap();
    let moved = workbook
        .defined_names()
        .into_iter()
        .find(|n| n.id == "h1")
        .unwrap();
    assert_eq!(moved.refers_to, "=Sheet1!$C$6:$D$7");
    assert!(matches!(
        workbook.link_value(FIRST, &anchor("h1")).unwrap(),
        LinkValue::Table { rows, .. } if rows[0][0].text == "1"
    ));
    // Kept in .xlsx as a hidden name.
    let (bytes, _) = xlsx::write(&workbook).unwrap();
    let zip = usual_ooxml::zip::Archive::new(&bytes).unwrap();
    let xml = String::from_utf8(zip.read("xl/workbook.xml").unwrap().unwrap()).unwrap();
    assert!(
        xml.contains(r#"<definedName name="_Link1" hidden="1">"#),
        "{xml}"
    );
    let (back, _) = xlsx::read(&bytes).unwrap();
    assert!(back.defined_names().iter().any(|n| n.name == "_Link1"));
}

const DOC: &str = "doc-1";

fn reference(anchor: &str, shown: &str) -> LinkReference {
    LinkReference {
        file: "book-1".into(),
        part: Some(DOC.into()),
        at: LinkAddress::Anchor {
            anchor: anchor.into(),
        },
        shown: shown.into(),
    }
}

fn link(anchor: &str, shown: &str, cached: Option<LinkValue>) -> Op {
    Op::SetDataLink {
        link: Box::new(DataLink {
            link: reference(anchor, shown),
            cached,
            checked: if anchor.is_empty() { 0.0 } else { 1.0 },
            error: None,
        }),
    }
}

fn number(n: f64) -> Option<LinkValue> {
    Some(LinkValue::Value {
        value: LinkScalar::Number(n),
        format: None,
        text: None,
    })
}

fn input(workbook: &Workbook, address: &str) -> String {
    let at = usual_sheets::CellRef::from_a1(address).unwrap();
    workbook.cell(FIRST, at.row, at.col).unwrap().unwrap().input
}

#[test]
fn link_sheet_002_a_formula_names_an_anchor_by_names_and_keeps_its_ids() {
    let mut workbook = Workbook::new();
    workbook
        .apply(link("a-1", "'Q3 report'#Revenue summary", None))
        .unwrap();
    set(&mut workbook, "A1", "='q3 REPORT'#Revenue Summary");
    set(&mut workbook, "A2", "=A1*2");
    // Never resolved: #N/A, and so what depends on it.
    assert_eq!(
        value(&workbook, "A1"),
        Value::Error(FormulaError::NotAvailable)
    );
    assert_eq!(input(&workbook, "A1"), "='Q3 report'#Revenue summary");
    // Kept by IDs in the file.
    assert!(file::to_json(&workbook).contains(r#""input":"='doc-1'#'a-1'""#));
    workbook
        .apply(link("a-1", "'Q3 report'#Revenue summary", number(21.0)))
        .unwrap();
    assert_eq!(value(&workbook, "A1"), Value::Number(21.0));
    assert_eq!(value(&workbook, "A2"), Value::Number(42.0));
    // Renamed document and anchor: shown with the names as they are now.
    workbook
        .apply(link("a-1", "Results#Totals (net)", number(21.0)))
        .unwrap();
    assert_eq!(input(&workbook, "A1"), "=Results#'Totals (net)'");
    assert_eq!(value(&workbook, "A2"), Value::Number(42.0));
    // Typed again by its new names, it is the same link.
    set(&mut workbook, "B1", "=LEN(Results#'Totals (net)')");
    assert_eq!(value(&workbook, "B1"), Value::Number(2.0));
    // One cache for every formula naming the place.
    assert_eq!(workbook.data_links().len(), 1);
    assert_eq!(workbook.data_links()[0].cells.len(), 2);
}

#[test]
fn link_sheet_002_errors_and_cached_values() {
    let mut workbook = Workbook::new();
    let mut failed = DataLink {
        link: reference("a-2", "Notes#Intro"),
        cached: None,
        checked: 5.0,
        error: Some(LinkError::MissingFile),
    };
    workbook
        .apply(Op::SetDataLink {
            link: Box::new(failed.clone()),
        })
        .unwrap();
    set(&mut workbook, "A1", "=Notes#Intro");
    // Unresolvable with no cached value.
    assert_eq!(
        value(&workbook, "A1"),
        Value::Error(FormulaError::Reference)
    );
    failed.cached = Some(LinkValue::Text {
        paragraphs: vec![
            LinkParagraph {
                text: "First".into(),
                style: None,
            },
            LinkParagraph {
                text: "Second".into(),
                style: None,
            },
        ],
    });
    workbook
        .apply(Op::SetDataLink {
            link: Box::new(failed),
        })
        .unwrap();
    // It keeps its cached value; text is its paragraphs joined by line breaks.
    assert_eq!(value(&workbook, "A1"), Value::Text("First\nSecond".into()));
    // An unknown name is no link the workbook has.
    set(&mut workbook, "A2", "=Elsewhere#Intro");
    assert_eq!(
        value(&workbook, "A2"),
        Value::Error(FormulaError::NotAvailable)
    );
    // A date is a date serial, shown as a date.
    workbook
        .apply(link(
            "a-3",
            "Notes#Due",
            Some(LinkValue::Value {
                value: LinkScalar::String("2026-12-06".into()),
                format: Some("date".into()),
                text: None,
            }),
        ))
        .unwrap();
    set(&mut workbook, "A3", "=Notes#Due");
    assert_eq!(value(&workbook, "A3"), Value::Number(46362.0));
    assert_eq!(
        workbook.cell(FIRST, 2, 0).unwrap().unwrap().display,
        "12/6/2026"
    );
}

#[test]
fn link_sheet_002_a_table_spills_with_its_column_names_first() {
    let table = LinkValue::Table {
        header: Some(true),
        columns: columns(&["Region", "Sales"]),
        rows: vec![
            vec![cell("East", None), cell("120", num(120.0))],
            vec![cell("West", None), cell("80", num(80.0))],
        ],
    };
    let mut workbook = Workbook::new();
    workbook
        .apply(link("t-1", "Notes#Sales", Some(table)))
        .unwrap();
    set(&mut workbook, "B2", "=Notes#Sales");
    set(&mut workbook, "E1", "=SUM(C3:C4)");
    assert_eq!(value(&workbook, "B2"), Value::Text("Region".into()));
    assert_eq!(value(&workbook, "C2"), Value::Text("Sales".into()));
    assert_eq!(value(&workbook, "B4"), Value::Text("West".into()));
    assert_eq!(value(&workbook, "E1"), Value::Number(200.0));
    // Blocked, it gives #SPILL!.
    set(&mut workbook, "C3", "x");
    assert_eq!(value(&workbook, "B2"), Value::Error(FormulaError::Spill));
    set(&mut workbook, "C3", "");
    assert_eq!(value(&workbook, "C4"), Value::Number(80.0));
}

#[test]
fn link_sheet_002_a_table_with_no_header_row_spills_only_its_rows() {
    let rows = vec![
        vec![cell("East", None), cell("120", num(120.0))],
        vec![cell("West", None), cell("80", num(80.0))],
    ];
    let mut workbook = Workbook::new();
    workbook
        .apply(link(
            "t-1",
            "Notes#Table 1",
            Some(LinkValue::Table {
                header: Some(false),
                columns: columns(&["Column 1", "Column 2"]),
                rows: rows.clone(),
            }),
        ))
        .unwrap();
    // Cached before the flag was kept: made-up names are not a header row, others are.
    workbook
        .apply(link(
            "t-2",
            "Notes#Old",
            Some(LinkValue::Table {
                header: None,
                columns: columns(&["Column 1", "Column 2"]),
                rows: rows.clone(),
            }),
        ))
        .unwrap();
    workbook
        .apply(link(
            "t-3",
            "Notes#Named",
            Some(LinkValue::Table {
                header: None,
                columns: columns(&["Region", "Sales"]),
                rows,
            }),
        ))
        .unwrap();
    set(&mut workbook, "A1", "=Notes#'Table 1'");
    set(&mut workbook, "D1", "=Notes#Old");
    set(&mut workbook, "G1", "=Notes#Named");
    assert_eq!(value(&workbook, "A1"), Value::Text("East".into()));
    assert_eq!(value(&workbook, "B2"), Value::Number(80.0));
    assert_eq!(value(&workbook, "A3"), Value::Empty);
    assert_eq!(value(&workbook, "D1"), Value::Text("East".into()));
    assert_eq!(value(&workbook, "G1"), Value::Text("Region".into()));
    assert_eq!(value(&workbook, "H3"), Value::Number(80.0));
}

#[test]
fn link_sheet_003_an_update_is_undone_as_one_step() {
    let mut workbook = Workbook::new();
    workbook
        .apply(link("a-1", "Notes#Total", number(1.0)))
        .unwrap();
    set(&mut workbook, "A1", "=Notes#Total+1");
    let before = file::to_json(&workbook);
    let applied = workbook
        .apply_with_reverse(link("a-1", "Notes#Total", number(5.0)))
        .unwrap();
    assert_eq!(value(&workbook, "A1"), Value::Number(6.0));
    workbook.apply_ops_with_reverse(applied.reverse).unwrap();
    assert_eq!(value(&workbook, "A1"), Value::Number(2.0));
    assert_eq!(file::to_json(&workbook), before);
    // A new link is undone by forgetting it.
    let applied = workbook
        .apply_with_reverse(link("a-9", "Notes#Other", number(1.0)))
        .unwrap();
    workbook.apply_ops_with_reverse(applied.reverse).unwrap();
    assert_eq!(file::to_json(&workbook), before);
    // The native file keeps the cache and reopens it.
    let reopened = file::from_json(&before).unwrap();
    assert_eq!(value(&reopened, "A1"), Value::Number(2.0));
    // Each place once.
    let mut json: serde_json::Value = serde_json::from_str(&before).unwrap();
    let links = json["dataLinks"].as_array_mut().unwrap();
    links.push(links[0].clone());
    assert!(file::from_json(&json.to_string()).is_err());
}

#[test]
fn link_sheet_006_xlsx_writes_values_and_keeps_the_link_in_its_own_part() {
    let table = LinkValue::Table {
        header: Some(true),
        columns: columns(&["Region", "Sales"]),
        rows: vec![vec![cell("East", None), cell("120", num(120.0))]],
    };
    let mut workbook = Workbook::new();
    workbook
        .apply(link("t-1", "'Q3 report'#Sales", Some(table)))
        .unwrap();
    workbook
        .apply(link("a-1", "Notes#Total", number(7.0)))
        .unwrap();
    set(&mut workbook, "A1", "='Q3 report'#Sales");
    set(&mut workbook, "D1", "=Notes#Total*2");
    set(&mut workbook, "E1", "=D1+1");
    set_on(&mut workbook, FIRST, "F1", "=Sheet1!B2");
    let (bytes, _) = xlsx::write(&workbook).unwrap();
    let zip = usual_ooxml::zip::Archive::new(&bytes).unwrap();
    let sheet = String::from_utf8(zip.read("xl/worksheets/sheet1.xml").unwrap().unwrap()).unwrap();
    // Excel sees the values as constants, and its own formulas as formulas.
    assert!(!sheet.contains("Q3") && !sheet.contains("doc-1"), "{sheet}");
    assert!(sheet.contains("<f>D1+1</f>"), "{sheet}");
    assert!(sheet.contains("<v>14</v>"), "{sheet}");
    assert!(sheet.contains("Region"), "{sheet}");
    let (back, omitted) = xlsx::read(&bytes).unwrap();
    assert!(
        !omitted.iter().any(|o| o.contains("customXml")),
        "{omitted:?}"
    );
    assert_eq!(input(&back, "A1"), "='Q3 report'#Sales");
    assert_eq!(input(&back, "D1"), "=Notes#Total*2");
    assert_eq!(value(&back, "B2"), Value::Number(120.0));
    assert_eq!(value(&back, "E1"), Value::Number(15.0));
    assert_eq!(back.data_links().len(), 2);
    // The spilled values are the spill again, not constants in its way.
    assert!(back.cell(FIRST, 1, 1).unwrap().unwrap().input.is_empty());
    // A file from elsewhere has no links.
    let plain = book(&[("A1", "5")]);
    let (bytes, _) = xlsx::write(&plain).unwrap();
    let (back, _) = xlsx::read(&bytes).unwrap();
    assert!(back.data_links().is_empty());
}

fn paste_link(workbook: &mut Workbook, source: &str, at: &str) {
    let copied = workbook.copy_range("summary", range(source)).unwrap();
    let to = usual_sheets::CellRef::from_a1(at).unwrap();
    workbook
        .apply(Op::PasteRange {
            sheet: FIRST.into(),
            at: to,
            source: Box::new(copied),
            mode: usual_sheets::PasteMode::LinkToSource,
        })
        .unwrap();
}

#[test]
fn link_sheet_004_paste_link_writes_formulas_as_excel_does() {
    let mut workbook = Workbook::new();
    workbook
        .apply(Op::AddSheet {
            id: "summary".into(),
            name: "Summary".into(),
        })
        .unwrap();
    workbook
        .apply(Op::AddSheet {
            id: "cost".into(),
            name: "Cost plan".into(),
        })
        .unwrap();
    set_on(&mut workbook, "summary", "B4", "120");
    set_on(&mut workbook, "summary", "C4", "x");
    set_on(&mut workbook, "cost", "A1", "9");
    // One cell: an absolute reference.
    paste_link(&mut workbook, "B4", "A1");
    assert_eq!(input(&workbook, "A1"), "=Summary!$B$4");
    assert_eq!(value(&workbook, "A1"), Value::Number(120.0));
    // A range: a relative reference in each cell; an empty source cell gives 0.
    paste_link(&mut workbook, "B4:C5", "D1");
    assert_eq!(input(&workbook, "D1"), "=Summary!B4");
    assert_eq!(input(&workbook, "E2"), "=Summary!C5");
    assert_eq!(value(&workbook, "E1"), Value::Text("x".into()));
    assert_eq!(workbook.cell(FIRST, 1, 3).unwrap().unwrap().display, "0");
    // A name with a space is quoted.
    let copied = workbook.copy_range("cost", range("A1")).unwrap();
    workbook
        .apply(Op::PasteRange {
            sheet: FIRST.into(),
            at: usual_sheets::CellRef::from_a1("G1").unwrap(),
            source: Box::new(copied),
            mode: usual_sheets::PasteMode::LinkToSource,
        })
        .unwrap();
    assert_eq!(input(&workbook, "G1"), "='Cost plan'!$A$1");
}
