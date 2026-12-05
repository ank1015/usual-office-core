//! A workbook, changed by operations.

use usual_core::{
    Border, BorderPatch, BorderStyle, CalculationMode, CellRef, Change, DefinedName, Error,
    FormatPatch, FormulaError, MAX_COLS, MAX_ROWS, MergeHow, Op, PageScale, PageSetup,
    PrintPlanRequest, PrintScope, Range, Value, Workbook, file,
};

fn set(sheet: &str, row: u32, col: u32, input: &str) -> Op {
    Op::SetCell {
        sheet: sheet.into(),
        row,
        col,
        input: input.into(),
    }
}

fn first_sheet(workbook: &Workbook) -> String {
    workbook.sheets()[0].id.clone()
}

#[test]
fn a_new_workbook_has_one_empty_sheet() {
    let workbook = Workbook::new();
    let sheets = workbook.sheets();
    assert_eq!(sheets.len(), 1);
    assert_eq!(sheets[0].name, "Sheet1");
    assert!(workbook.cells(&sheets[0].id).unwrap().is_empty());
}

#[test]
fn a_cell_keeps_its_input_and_says_its_value() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    workbook.apply(set(&sheet, 2, 1, "12.5")).unwrap();
    workbook.apply(set(&sheet, 0, 0, "hello")).unwrap();

    let cell = workbook.cell(&sheet, 2, 1).unwrap().unwrap();
    assert_eq!(cell.input, "12.5");
    assert_eq!(cell.value, Value::Number(12.5));

    // Listed in row and then column order, whatever order they were set in.
    let cells = workbook.cells(&sheet).unwrap();
    let at: Vec<_> = cells.iter().map(|c| (c.row, c.col)).collect();
    assert_eq!(at, [(0, 0), (2, 1)]);
}

#[test]
fn an_empty_input_empties_the_cell() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    workbook.apply(set(&sheet, 0, 0, "x")).unwrap();
    workbook.apply(set(&sheet, 0, 0, "  ")).unwrap();
    assert_eq!(workbook.cell(&sheet, 0, 0).unwrap(), None);
    assert!(workbook.cells(&sheet).unwrap().is_empty());
}

#[test]
fn a_refused_operation_changes_nothing() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    workbook.apply(set(&sheet, 0, 0, "kept")).unwrap();
    workbook
        .apply(Op::SetDefinedName {
            definition: named(&sheet, "keep-name", "KeepValue", "=42"),
        })
        .unwrap();
    let before = workbook.clone();

    let refused = [
        Op::AcceptSuggestions {
            sheet: sheet.clone(),
            ids: None,
        },
        Op::RejectSuggestions {
            sheet: sheet.clone(),
            ids: None,
        },
        set("no-such-sheet", 0, 0, "x"),
        set(&sheet, usual_core::MAX_ROWS, 0, "x"),
        set(&sheet, 0, usual_core::MAX_COLS, "x"),
        set(&sheet, 0, 0, &"x".repeat(usual_core::MAX_INPUT_LEN + 1)),
        Op::ClearCells {
            sheet: "no-such-sheet".into(),
            ranges: vec![region(0, 0, 0, 0)],
        },
        Op::ClearCells {
            sheet: sheet.clone(),
            ranges: vec![region(0, 0, 0, 0), region(1, 1, 0, 1)],
        },
        Op::ClearCells {
            sheet: sheet.clone(),
            ranges: vec![region(0, 0, 0, 0), region(0, 0, MAX_ROWS, 0)],
        },
        Op::RemoveSheet {
            sheet: sheet.clone(),
        },
        Op::AddSheet {
            id: sheet.clone(),
            name: "Other".into(),
        },
        Op::AddSheet {
            id: "s2".into(),
            name: "sheet1".into(),
        },
        Op::InsertRows {
            sheet: sheet.clone(),
            at: 0,
            count: 0,
        },
        Op::InsertColumns {
            sheet: sheet.clone(),
            at: 0,
            count: MAX_COLS,
        },
        Op::DeleteRows {
            sheet: sheet.clone(),
            start: 0,
            end: MAX_ROWS,
        },
        Op::DeleteColumns {
            sheet: "no-such-sheet".into(),
            start: 0,
            end: 0,
        },
        Op::InsertCells {
            sheet: sheet.clone(),
            range: region(0, MAX_COLS, 0, MAX_COLS),
            shift: usual_core::InsertShift::Down,
        },
        Op::DeleteCells {
            sheet: sheet.clone(),
            range: region(1, 0, 0, 0),
            shift: usual_core::DeleteShift::Up,
        },
    ];
    for op in refused
        .into_iter()
        .chain(refused_home_operations(&sheet))
        .chain(refused_insert_operations(&sheet))
        .chain(refused_slicer_and_drawing_moves(&sheet))
        .chain(refused_component_operations(&sheet))
        .chain(refused_data_operations(&sheet))
        .chain(refused_outline_and_split_operations(&sheet))
        .chain(refused_print_and_formula_operations(&sheet))
        .chain(refused_print_titles_headers_and_footers(&sheet))
        .chain(refused_name_operations(&sheet))
        .chain(refused_doc_operations(&sheet))
    {
        assert!(workbook.apply(op.clone()).is_err(), "{op:?}");
        assert_eq!(workbook, before, "{op:?}");
    }
}

/// A document's edits on a tab that is not a document, or that is not there. Those refused on a
/// document are in `tests/docs.rs`, each checked to change nothing.
fn refused_doc_operations(sheet: &str) -> Vec<Op> {
    [sheet, "no-such-sheet"]
        .into_iter()
        .flat_map(|sheet| {
            [
                serde_json::json!({ "type": "insertText", "sheet": sheet, "paragraph": "p1", "at": 0, "text": "x" }),
                serde_json::json!({ "type": "deleteText", "sheet": sheet, "paragraph": "p1", "from": 0, "to": 0 }),
                serde_json::json!({ "type": "formatText", "sheet": sheet, "paragraph": "p1", "from": 0, "to": 0, "marks": {} }),
                serde_json::json!({ "type": "splitParagraph", "sheet": sheet, "paragraph": "p1", "at": 0, "id": "p2" }),
                serde_json::json!({ "type": "joinParagraphs", "sheet": sheet, "paragraph": "p1" }),
                serde_json::json!({ "type": "setParagraph", "sheet": sheet, "paragraph": "p1" }),
                serde_json::json!({ "type": "insertParagraphs", "sheet": sheet, "after": null, "paragraphs": [] }),
                serde_json::json!({ "type": "removeParagraphs", "sheet": sheet, "paragraphs": [] }),
                serde_json::json!({ "type": "setDoc", "sheet": sheet, "paragraphs": [{ "id": "p1", "style": "Normal" }] }),
            ]
        })
        .map(|value| serde_json::from_value(value).unwrap())
        .collect()
}

fn refused_home_operations(sheet: &str) -> Vec<Op> {
    vec![
        Op::ClearSelection {
            sheet: sheet.to_owned(),
            ranges: vec![region(0, 0, 0, 0), region(1, 1, 0, 1)],
            mode: usual_core::ClearMode::All,
        },
        Op::SetNote {
            sheet: sheet.to_owned(),
            row: 0,
            col: 0,
            text: Some(" ".into()),
        },
        Op::SetFormat {
            sheet: sheet.to_owned(),
            range: region(0, 0, 0, 0),
            format: FormatPatch {
                indent: Change::Set(251),
                ..FormatPatch::default()
            },
        },
        Op::SetConditionalRule {
            sheet: sheet.to_owned(),
            rule: usual_core::ConditionalRule {
                id: "invalid".into(),
                ranges: vec![region(0, 0, 0, 0)],
                anchor: None,
                stop_if_true: false,
                effect: usual_core::ConditionalEffect::DataBar {
                    color: "not a color".into(),
                    negative_color: None,
                    min: None,
                    max: None,
                    bar_only: false,
                },
            },
        },
        Op::AddStyledTable {
            sheet: sheet.to_owned(),
            id: "t1".into(),
            range: region(0, 0, 1, 1),
            name: "Sales".into(),
            has_header: false,
            style: usual_core::TableStyle {
                preset: Some(usual_core::TableStylePreset {
                    family: usual_core::TableStyleFamily::Dark,
                    index: 12,
                }),
                color: None,
            },
        },
        Op::ClearFilterCriteria {
            sheet: sheet.to_owned(),
        },
        Op::PasteSheet {
            id: "pasted".into(),
            snapshot: "not a workbook".into(),
        },
    ]
}

fn refused_insert_operations(sheet: &str) -> Vec<Op> {
    use usual_core::{
        CellRef, ChartAnchor, Drawing, DrawingContent, DrawingPlacement, ImageFormat,
        PivotAggregate, PivotMeasure, PivotShowAs, PivotSort, PivotSource, PivotTable,
    };
    let cell = CellRef { row: 0, col: 0 };
    let drawing = |placement, content, rotation| Op::SetDrawing {
        sheet: sheet.to_owned(),
        drawing: Drawing {
            id: "image".into(),
            placement,
            content,
            rotation,
            flip_horizontal: false,
            flip_vertical: false,
            lock_aspect: false,
        },
    };
    let png = || DrawingContent::Picture {
        format: ImageFormat::Png,
        bytes: b"\x89PNG\r\n\x1a\n\0\0".to_vec(),
        alt_text: String::new(),
    };
    let pivot = |field, name: Option<String>, sort| Op::SetPivotTable {
        sheet: sheet.to_owned(),
        pivot: PivotTable {
            id: "invalid".into(),
            source: PivotSource::Range {
                sheet: sheet.to_owned(),
                range: region(0, 0, 1, 1),
            },
            anchor: cell,
            rows: vec![],
            columns: vec![],
            filters: vec![],
            measures: vec![PivotMeasure {
                field,
                aggregate: PivotAggregate::Sum,
                show_as: PivotShowAs::Normal,
                name,
            }],
            sort,
            value_filters: vec![],
        },
    };
    vec![
        Op::SetCheckboxes {
            sheet: sheet.to_owned(),
            ranges: vec![region(0, 0, 10_000, 10_000)],
            enabled: true,
        },
        drawing(
            DrawingPlacement::InCell { cell },
            DrawingContent::Picture {
                format: ImageFormat::Png,
                bytes: b"not a PNG".to_vec(),
                alt_text: String::new(),
            },
            0.0,
        ),
        // A picture in a cell does not turn.
        drawing(DrawingPlacement::InCell { cell }, png(), 90.0),
        drawing(
            DrawingPlacement::OverCells {
                anchor: ChartAnchor {
                    row: 0,
                    col: 0,
                    dx: 0,
                    dy: 0,
                },
                width: 10,
                height: 10,
            },
            png(),
            f64::NAN,
        ),
        pivot(2, None, None),
        pivot(1, Some("  ".into()), None),
        pivot(1, Some("x".repeat(256)), None),
        pivot(
            1,
            None,
            Some(PivotSort {
                measure: Some(1),
                descending: false,
            }),
        ),
        // A value filter on a field that is not a row or column field.
        {
            let mut op = pivot(1, None, None);
            if let Op::SetPivotTable { pivot, .. } = &mut op {
                pivot.value_filters = vec![usual_core::PivotValueFilter {
                    field: 0,
                    measure: 0,
                    condition: usual_core::PivotValueCondition::Greater { value: 1.0 },
                }];
            }
            op
        },
    ]
}

fn refused_slicer_and_drawing_moves(sheet: &str) -> Vec<Op> {
    use usual_core::{CellRef, ChartAnchor, DrawingPlacement, Slicer};
    let cell = CellRef { row: 0, col: 0 };
    let slicer = |pivots: &[&str], table: Option<&str>| Op::SetSlicer {
        sheet: sheet.to_owned(),
        slicer: Slicer {
            id: "slicer".into(),
            pivots: pivots.iter().map(|&id| id.to_owned()).collect(),
            table: table.map(str::to_owned),
            field: 0,
            selected: vec![],
            anchor: ChartAnchor {
                row: 0,
                col: 0,
                dx: 0,
                dy: 0,
            },
            width: 100,
            height: 100,
        },
    };
    vec![
        slicer(&["no pivot"], None),
        // Neither pivot tables nor a table; both; a table that is not there.
        slicer(&[], None),
        slicer(&["no pivot"], Some("no table")),
        slicer(&[], Some("no table")),
        Op::MoveDrawing {
            sheet: sheet.to_owned(),
            id: "no drawing".into(),
            placement: DrawingPlacement::InCell { cell },
        },
        Op::ReorderDrawing {
            sheet: sheet.to_owned(),
            id: "no drawing".into(),
            to: 0,
        },
    ]
}

#[test]
fn clearing_ranges_keeps_dimensions_and_formats_and_updates_other_sheets() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    let layout = workbook.layout(&sheet).unwrap();
    workbook.apply(set(&sheet, 0, 0, "1")).unwrap();
    workbook.apply(set(&sheet, 1, 1, "2")).unwrap();
    workbook.apply(set(&sheet, 1, 0, "kept")).unwrap();
    workbook
        .apply(Op::SetFormat {
            sheet: sheet.clone(),
            range: region(1, 1, 1, 1),
            format: FormatPatch {
                bold: Change::Set(true),
                ..FormatPatch::default()
            },
        })
        .unwrap();
    let formats = workbook.formats(&sheet).unwrap();
    workbook
        .apply(Op::AddSheet {
            id: "other".into(),
            name: "Other".into(),
        })
        .unwrap();
    workbook
        .apply(set("other", 0, 0, "=Sheet1!A1+Sheet1!B2"))
        .unwrap();
    assert_eq!(
        workbook.cells("other").unwrap()[0].value,
        Value::Number(3.0)
    );
    workbook
        .apply(Op::ClearCells {
            sheet: sheet.clone(),
            ranges: vec![region(0, 0, 0, MAX_COLS - 1), region(0, 1, MAX_ROWS - 1, 1)],
        })
        .unwrap();
    let cells = workbook.cells(&sheet).unwrap();
    assert_eq!(cells.len(), 1);
    assert_eq!(cells[0].input, "kept");
    assert_eq!(workbook.layout(&sheet).unwrap(), layout);
    assert_eq!(workbook.formats(&sheet).unwrap(), formats);
    assert_eq!(
        workbook.cells("other").unwrap()[0].value,
        Value::Number(0.0)
    );
}

fn region(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Range {
    Range {
        start_row,
        start_col,
        end_row,
        end_col,
    }
}

fn cell_style_and_merge_refusals(sheet: &str) -> [(Op, &'static str); 6] {
    let backwards = region(5, 5, 4, 4);
    let far = region(MAX_ROWS - 1, MAX_COLS - 1, MAX_ROWS - 1, MAX_COLS - 1);
    [
        (
            Op::SetFormat {
                sheet: sheet.into(),
                range: far,
                format: FormatPatch {
                    font_size: Change::Set(0.0),
                    ..FormatPatch::default()
                },
            },
            "invalid_format",
        ),
        (
            Op::ClearFormat {
                sheet: sheet.into(),
                range: backwards,
            },
            "out_of_bounds",
        ),
        (
            Op::SetBorders {
                sheet: sheet.into(),
                range: far,
                borders: BorderPatch {
                    top: Change::Set(Border {
                        style: BorderStyle::Solid,
                        color: "#gg0000".into(),
                    }),
                    ..BorderPatch::default()
                },
            },
            "invalid_format",
        ),
        (
            Op::Merge {
                sheet: sheet.into(),
                range: region(0, 1, 0, 2),
                how: MergeHow::All,
            },
            "invalid_merge",
        ),
        (
            Op::Unmerge {
                sheet: sheet.into(),
                range: backwards,
            },
            "out_of_bounds",
        ),
        (set(sheet, 0, 1, ""), "invalid_merge"),
    ]
}

fn layout_refusals(sheet: &str) -> [(Op, &'static str); 8] {
    [
        (
            Op::SetColumnWidth {
                sheet: sheet.into(),
                start: 0,
                end: 1,
                width: 1,
            },
            "out_of_bounds",
        ),
        (
            Op::SetRowHeight {
                sheet: sheet.into(),
                start: 0,
                end: 1,
                height: 2001,
            },
            "out_of_bounds",
        ),
        (
            Op::HideRows {
                sheet: sheet.into(),
                start: 0,
                end: MAX_ROWS,
            },
            "out_of_bounds",
        ),
        (
            Op::HideColumns {
                sheet: sheet.into(),
                start: 1,
                end: 0,
            },
            "out_of_bounds",
        ),
        (
            Op::ShowRows {
                sheet: sheet.into(),
                start: 1,
                end: 0,
            },
            "out_of_bounds",
        ),
        (
            Op::ShowColumns {
                sheet: sheet.into(),
                start: 0,
                end: MAX_COLS,
            },
            "out_of_bounds",
        ),
        (
            Op::Freeze {
                sheet: sheet.into(),
                rows: 2,
                columns: 101,
            },
            "out_of_bounds",
        ),
        (
            Op::SetSheetSize {
                sheet: sheet.into(),
                rows: 1,
                columns: 0,
            },
            "out_of_bounds",
        ),
    ]
}

fn sheet_refusals(sheet: &str) -> [(Op, &'static str); 6] {
    [
        (
            Op::SetSheetColor {
                sheet: sheet.into(),
                color: Some("red".into()),
            },
            "invalid_format",
        ),
        (
            Op::ShowSheet {
                sheet: "missing".into(),
            },
            "unknown_sheet",
        ),
        (
            Op::HideSheet {
                sheet: sheet.into(),
            },
            "last_visible_sheet",
        ),
        (
            Op::MoveSheet {
                sheet: sheet.into(),
                to: 1,
            },
            "out_of_bounds",
        ),
        (
            Op::DuplicateSheet {
                sheet: sheet.into(),
                id: sheet.into(),
            },
            "duplicate_sheet_id",
        ),
        (
            Op::DuplicateSheet {
                sheet: sheet.into(),
                id: String::new(),
            },
            "invalid_sheet_id",
        ),
    ]
}

#[test]
fn refused_sheet_model_operations_leave_the_whole_workbook_unchanged() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    workbook.apply(set(&sheet, 0, 0, "kept")).unwrap();
    workbook
        .apply(Op::Merge {
            sheet: sheet.clone(),
            range: region(0, 0, 0, 1),
            how: MergeHow::All,
        })
        .unwrap();
    let before = workbook.clone();
    for (op, code) in cell_style_and_merge_refusals(&sheet)
        .into_iter()
        .chain(layout_refusals(&sheet))
        .chain(sheet_refusals(&sheet))
    {
        assert_eq!(
            workbook.apply(op.clone()).unwrap_err().code(),
            code,
            "{op:?}"
        );
        assert_eq!(workbook, before, "{op:?}");
    }
}

#[test]
fn full_sheet_edits_keep_formats_and_borders_compact_until_listed() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    let full = region(0, 0, MAX_ROWS - 1, MAX_COLS - 1);
    let border = Border {
        style: BorderStyle::Double,
        color: "#01ab23".into(),
    };
    workbook
        .apply(Op::SetFormat {
            sheet: sheet.clone(),
            range: full,
            format: FormatPatch {
                bold: Change::Set(true),
                ..FormatPatch::default()
            },
        })
        .unwrap();
    workbook
        .apply(Op::SetBorders {
            sheet: sheet.clone(),
            range: full,
            borders: BorderPatch {
                inner_horizontal: Change::Set(border.clone()),
                ..BorderPatch::default()
            },
        })
        .unwrap();
    assert_eq!(
        workbook
            .format(&sheet, MAX_ROWS - 1, MAX_COLS - 1)
            .unwrap()
            .bold,
        Some(true)
    );

    let json = file::to_json(&workbook);
    assert!(json.len() < 1000);
    let opened = file::from_json(&json).unwrap();
    assert_eq!(opened, workbook);
    // The readers by region give one rectangle for the whole sheet, not a record per cell.
    let formats = opened.format_regions(&sheet).unwrap();
    assert_eq!(formats.len(), 1);
    assert_eq!(formats[0].range, full);
    let edges = opened.border_regions(&sheet).unwrap().horizontal;
    assert_eq!(edges.len(), 1);
    assert_eq!(
        (edges[0].range, &edges[0].border),
        (region(1, 0, MAX_ROWS - 1, MAX_COLS - 1), &border)
    );
}

#[test]
fn sheets_are_added_renamed_and_removed() {
    let mut workbook = Workbook::new();
    let first = first_sheet(&workbook);
    workbook
        .apply(Op::AddSheet {
            id: "s2".into(),
            name: "Costs".into(),
        })
        .unwrap();
    workbook
        .apply(Op::RenameSheet {
            sheet: first.clone(),
            name: "Income".into(),
        })
        .unwrap();
    // A sheet may be renamed to its own name in another case.
    workbook
        .apply(Op::RenameSheet {
            sheet: "s2".into(),
            name: "COSTS".into(),
        })
        .unwrap();
    let names: Vec<_> = workbook.sheets().into_iter().map(|s| s.name).collect();
    assert_eq!(names, ["Income", "COSTS"]);

    workbook.apply(Op::RemoveSheet { sheet: first }).unwrap();
    assert_eq!(workbook.sheets().len(), 1);
    assert_eq!(
        workbook.apply(Op::RemoveSheet { sheet: "s2".into() }),
        Err(Error::LastVisibleSheet)
    );
}

#[test]
fn sheet_names_are_ones_excel_takes() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for name in [
        "",
        "  ",
        "a/b",
        "a[1]",
        "what?",
        "'quoted'",
        &"x".repeat(32),
    ] {
        let result = workbook.apply(Op::RenameSheet {
            sheet: sheet.clone(),
            name: name.into(),
        });
        assert!(
            matches!(result, Err(Error::InvalidSheetName { .. })),
            "{name:?}"
        );
    }
}

#[test]
fn every_error_has_a_code_and_a_message() {
    let errors = [
        Error::UnknownSheet("x".into()),
        Error::LastVisibleSheet,
        Error::NewerFile { version: 9 },
        Error::InvalidComponent("bad"),
    ];
    for error in errors {
        assert!(!error.code().is_empty());
        assert!(!error.to_string().is_empty());
    }
}

#[test]
fn a_rename_that_would_make_an_input_too_long_is_refused_atomically() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    workbook.apply(set(&sheet, 0, 0, "=Sheet1!A3")).unwrap();
    let formula = "=Sheet1!A3";
    let padding = " ".repeat(usual_core::MAX_INPUT_LEN - formula.len());
    workbook
        .apply(set(&sheet, 1, 0, &format!("{formula}{padding}")))
        .unwrap();
    let before = workbook.clone();
    assert!(matches!(
        workbook.apply(Op::RenameSheet {
            sheet,
            name: "A longer sheet name".into()
        }),
        Err(Error::InputTooLong { .. }),
    ));
    assert_eq!(workbook, before);
}

fn named(sheet: &str, id: &str, name: &str, refers_to: &str) -> DefinedName {
    DefinedName {
        id: id.into(),
        name: name.into(),
        sheet: sheet.into(),
        refers_to: refers_to.into(),
        comment: None,
        scope: None,
        anchor: None,
    }
}

fn refused_name_operations(sheet: &str) -> Vec<Op> {
    vec![
        Op::SetDefinedName {
            definition: DefinedName {
                anchor: Some(CellRef {
                    row: 1_048_576,
                    col: 0,
                }),
                ..named(sheet, "bad-anchor", "OtherValue", "=A1")
            },
        },
        Op::SetDefinedName {
            definition: named(sheet, "bad-backslash", "\\a-b", "=1"),
        },
        Op::SetDefinedName {
            definition: named(sheet, "bare-backslash", "\\", "=1"),
        },
    ]
}

fn refused_print_titles_headers_and_footers(sheet: &str) -> Vec<Op> {
    vec![
        Op::SetPrintTitles {
            sheet: sheet.into(),
            rows: Some(usual_core::LineSpan { start: 2, end: 1 }),
            columns: None,
        },
        Op::SetPrintTitles {
            sheet: sheet.into(),
            rows: None,
            columns: Some(usual_core::LineSpan {
                start: 0,
                end: usual_core::MAX_COLS,
            }),
        },
        Op::SetHeaderFooter {
            sheet: sheet.into(),
            header_footer: usual_core::HeaderFooter {
                first_header: usual_core::HeaderFooterText {
                    left: "x".repeat(256),
                    ..usual_core::HeaderFooterText::default()
                },
                ..usual_core::HeaderFooter::default()
            },
        },
    ]
}

fn refused_print_and_formula_operations(sheet: &str) -> Vec<Op> {
    vec![
        Op::SetPageSetup {
            sheet: sheet.into(),
            setup: PageSetup {
                scale: PageScale::Custom { percent: 401 },
                ..PageSetup::default()
            },
        },
        Op::SetSheetRightToLeft {
            sheet: "unknown".into(),
            enabled: true,
        },
        Op::SetPrintAreas {
            sheet: sheet.into(),
            areas: vec![region(2, 0, 0, 0)],
        },
        Op::AddPrintArea {
            sheet: sheet.into(),
            area: region(0, 0, MAX_ROWS, 0),
        },
        Op::SetPageBreak {
            sheet: sheet.into(),
            row: None,
            column: None,
            enabled: true,
        },
        Op::SetPageBreak {
            sheet: sheet.into(),
            row: Some(2),
            column: Some(0),
            enabled: true,
        },
        Op::ResetPageBreaks {
            sheet: "unknown".into(),
        },
        Op::SetDefinedName {
            definition: named(sheet, "", "ValidName", "=1"),
        },
        Op::SetDefinedName {
            definition: named("unknown", "new", "ValidName", "=1"),
        },
        Op::SetDefinedName {
            definition: named(sheet, "bad-name", "R1C1", "=1"),
        },
        Op::SetDefinedName {
            definition: named(sheet, "unrelated", "keepvalue", "=2"),
        },
        Op::SetDefinedName {
            definition: named(sheet, "bad-definition", "OtherValue", "=SUM("),
        },
        Op::SetDefinedName {
            definition: DefinedName {
                comment: Some("x".repeat(256)),
                ..named(sheet, "bad-comment", "OtherValue", "=1")
            },
        },
        Op::SetDefinedName {
            definition: DefinedName {
                scope: Some("unknown".into()),
                ..named(sheet, "bad-scope", "OtherValue", "=1")
            },
        },
        Op::SetPageSetup {
            sheet: sheet.into(),
            setup: PageSetup {
                scale: PageScale::FitTo {
                    width: 0,
                    height: 0,
                },
                ..PageSetup::default()
            },
        },
        Op::SetPageSetup {
            sheet: sheet.into(),
            setup: PageSetup {
                margins: usual_core::PageMargins::Custom {
                    top: 1.0,
                    bottom: 1.0,
                    left: 4.5,
                    right: 4.0,
                },
                ..PageSetup::default()
            },
        },
        Op::RemoveDefinedName {
            id: "unknown".into(),
        },
        Op::CalculateSheet {
            sheet: "unknown".into(),
        },
    ]
}

#[test]
fn print_areas_union_follow_rows_and_exclude_hidden_lines() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        Op::SetPrintAreas {
            sheet: sheet.clone(),
            areas: vec![region(0, 0, 3, 1)],
        },
        Op::AddPrintArea {
            sheet: sheet.clone(),
            area: region(2, 1, 4, 2),
        },
        Op::SetPageBreak {
            sheet: sheet.clone(),
            row: Some(3),
            column: None,
            enabled: true,
        },
        Op::InsertRows {
            sheet: sheet.clone(),
            at: 1,
            count: 1,
        },
        Op::HideRows {
            sheet: sheet.clone(),
            start: 0,
            end: 0,
        },
        Op::HideColumns {
            sheet: sheet.clone(),
            start: 1,
            end: 1,
        },
        Op::AddSheet {
            id: "hidden".into(),
            name: "Hidden".into(),
        },
        set("hidden", 0, 0, "hidden contents"),
        Op::HideSheet {
            sheet: "hidden".into(),
        },
    ] {
        workbook.apply(op).unwrap();
    }
    let page_layout = workbook.page_layout(&sheet).unwrap();
    assert_eq!(page_layout.row_breaks, [4]);
    let request = PrintPlanRequest {
        sheet: sheet.clone(),
        scope: PrintScope::Workbook,
        selection: None,
        ignore_print_area: None,
        setup: None,
        fields: None,
    };
    let pages = workbook.print_plan(&request).unwrap();
    let mut output = std::collections::BTreeSet::new();
    for page in &pages {
        assert_eq!(page.sheet, sheet);
        for &row in &page.rows {
            for &col in &page.columns {
                assert!(output.insert((row, col)));
            }
        }
    }
    assert_eq!(
        output,
        [(1, 0), (2, 0), (3, 0), (3, 2), (4, 0), (4, 2), (5, 2)]
            .into_iter()
            .collect()
    );
    assert!(
        workbook
            .print_plan(&PrintPlanRequest {
                ignore_print_area: Some(true),
                ..request.clone()
            })
            .unwrap()
            .is_empty()
    );
    let selection = workbook
        .print_plan(&PrintPlanRequest {
            scope: PrintScope::Selection,
            selection: Some(region(6, 4, 8, 5)),
            ..request
        })
        .unwrap();
    assert_eq!(selection[0].rows, [6, 7, 8]);
    assert_eq!(selection[0].columns, [4, 5]);
}

#[test]
fn names_follow_sheet_and_cell_moves_and_preserve_literals() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        Op::AddSheet {
            id: "data".into(),
            name: "Data".into(),
        },
        set("data", 0, 0, "7"),
        Op::SetDefinedName {
            definition: named(&sheet, "sales", "Sales", "=Data!A1"),
        },
        Op::SetDefinedName {
            definition: named(&sheet, "double", "Twice", "=Sales*2"),
        },
        set(&sheet, 0, 0, "=Twice"),
        set(&sheet, 0, 1, "=Sales&\" Sales\""),
        Op::RenameSheet {
            sheet: "data".into(),
            name: "New Data".into(),
        },
        Op::InsertRows {
            sheet: "data".into(),
            at: 0,
            count: 1,
        },
        Op::SetDefinedName {
            definition: named(&sheet, "sales", "Revenue", "='New Data'!A2"),
        },
    ] {
        workbook.apply(op).unwrap();
    }
    let names = workbook.defined_names();
    assert_eq!(names[0].refers_to, "='New Data'!A2");
    assert_eq!(names[1].refers_to, "=Revenue*2");
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Number(14.0)
    );
    assert_eq!(
        workbook.cell(&sheet, 0, 1).unwrap().unwrap().input,
        "=Revenue&\" Sales\""
    );
    workbook
        .apply(Op::RemoveSheet {
            sheet: "data".into(),
        })
        .unwrap();
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Error(FormulaError::Reference)
    );

    workbook
        .apply(Op::SetDefinedName {
            definition: named(&sheet, "sales", "Revenue", "=Twice"),
        })
        .unwrap();
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Error(FormulaError::Reference)
    );
    workbook
        .apply(Op::RemoveDefinedName { id: "sales".into() })
        .unwrap();
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Error(FormulaError::Name)
    );
}

#[test]
fn manual_calculation_uses_the_other_sheets_cached_values() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        Op::AddSheet {
            id: "data".into(),
            name: "Data".into(),
        },
        set("data", 0, 0, "10"),
        set("data", 0, 1, "=A1*2"),
        set(&sheet, 0, 0, "=Data!B1+1"),
        Op::SetCalculationMode {
            mode: CalculationMode::Manual,
        },
        set("data", 0, 0, "20"),
        Op::CalculateSheet {
            sheet: sheet.clone(),
        },
    ] {
        workbook.apply(op).unwrap();
    }
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Number(21.0)
    );
    workbook
        .apply(Op::CalculateSheet {
            sheet: "data".into(),
        })
        .unwrap();
    assert_eq!(
        workbook.cell("data", 0, 1).unwrap().unwrap().value,
        Value::Number(40.0)
    );
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Number(21.0)
    );
    workbook.apply(Op::CalculateWorkbook).unwrap();
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Number(41.0)
    );

    workbook.apply(set("data", 0, 0, "30")).unwrap();
    workbook
        .apply(Op::SetCalculationMode {
            mode: CalculationMode::AutomaticExceptForDataTables,
        })
        .unwrap();
    assert_eq!(
        workbook.cell(&sheet, 0, 0).unwrap().unwrap().value,
        Value::Number(61.0)
    );
}

#[test]
fn fitting_a_print_area_uses_one_page_and_preserves_its_saved_breaks() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        Op::SetPrintAreas {
            sheet: sheet.clone(),
            areas: vec![region(0, 0, 2, 9)],
        },
        Op::AddPrintArea {
            sheet: sheet.clone(),
            area: region(2, 0, 75, 9),
        },
        Op::SetPageBreak {
            sheet: sheet.clone(),
            row: Some(2),
            column: Some(2),
            enabled: true,
        },
        Op::SetPageSetup {
            sheet: sheet.clone(),
            setup: PageSetup {
                scale: PageScale::FitPage,
                ..PageSetup::default()
            },
        },
        set(&sheet, 2, 0, "exclude"),
        Op::SetFilter {
            sheet: sheet.clone(),
            range: Some(region(0, 0, 10, 9)),
        },
        Op::SetFilterCriteria {
            sheet: sheet.clone(),
            column: 0,
            criteria: Some(usual_core::FilterCriteria {
                hidden_values: vec!["exclude".into()],
                ..usual_core::FilterCriteria::default()
            }),
        },
    ] {
        workbook.apply(op).unwrap();
    }
    let saved = workbook.page_layout(&sheet).unwrap();
    assert_eq!(saved.print_areas, [region(0, 0, 75, 9)]);
    assert_eq!(saved.row_breaks, [2]);
    assert_eq!(saved.column_breaks, [2]);
    let pages = workbook
        .print_plan(&PrintPlanRequest {
            sheet,
            scope: PrintScope::Sheet,
            selection: None,
            ignore_print_area: None,
            setup: None,
            fields: None,
        })
        .unwrap();
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].rows.len(), 75);
    assert!(!pages[0].rows.contains(&2));
    assert_eq!(pages[0].columns.len(), 10);
    assert!(pages[0].scale < 1.0);
}

#[test]
fn a_defined_name_can_follow_a_renamed_table() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        set(&sheet, 0, 0, "Income"),
        set(&sheet, 1, 0, "3"),
        Op::AddTable {
            sheet: sheet.clone(),
            id: "table".into(),
            name: "Orders".into(),
            range: region(0, 0, 1, 0),
            has_header: true,
        },
        Op::SetDefinedName {
            definition: named(&sheet, "sales", "Sales", "=Orders[Income]"),
        },
        set(&sheet, 0, 1, "=SUM(Sales)"),
        Op::RenameTable {
            table: "table".into(),
            name: "Transactions".into(),
        },
        set(&sheet, 0, 0, "Revenue"),
    ] {
        workbook.apply(op).unwrap();
    }
    assert_eq!(
        workbook.defined_names()[0].refers_to,
        "=Transactions[Revenue]"
    );
    assert_eq!(
        workbook.cell(&sheet, 0, 1).unwrap().unwrap().value,
        Value::Number(3.0)
    );

    let before = workbook.clone();
    assert!(matches!(
        workbook.apply(Op::SetDefinedName {
            definition: named(&sheet, "duplicate", "Transactions", "=1"),
        }),
        Err(Error::DuplicateDefinedName(_))
    ));
    assert!(matches!(
        workbook.apply(Op::RenameTable {
            table: "table".into(),
            name: "Sales".into(),
        }),
        Err(Error::DuplicateTableName(_))
    ));
    assert_eq!(workbook, before);
}

#[test]
fn moving_blank_print_cells_off_the_sheet_drops_their_area() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    let last = workbook.layout(&sheet).unwrap().row_count - 1;
    assert_eq!(last, MAX_ROWS - 1);
    workbook
        .apply(Op::SetPrintAreas {
            sheet: sheet.clone(),
            areas: vec![region(last, 0, last, 0)],
        })
        .unwrap();
    workbook
        .apply(Op::InsertCells {
            sheet: sheet.clone(),
            range: region(last, 0, last, 0),
            shift: usual_core::InsertShift::Down,
        })
        .unwrap();
    // The sheet keeps Excel's size: the blank cell pushed past its end goes, and its area.
    assert_eq!(workbook.page_layout(&sheet).unwrap().print_areas, []);
    assert_eq!(workbook.layout(&sheet).unwrap().row_count, MAX_ROWS);
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );
}

#[test]
fn removing_a_names_home_sheet_invalidates_its_local_references() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        Op::AddSheet {
            id: "removed".into(),
            name: "Removed".into(),
        },
        Op::SetDefinedName {
            definition: named("removed", "literal", "Literal", "=64"),
        },
        Op::SetDefinedName {
            definition: named("removed", "local", "Local", "=A1"),
        },
        Op::SetDefinedName {
            definition: named("removed", "remote", "Remote", "=Sheet1!A1"),
        },
        set(&sheet, 0, 0, "6"),
        set(&sheet, 0, 1, "=SUM(Literal, Remote)"),
        set(&sheet, 0, 2, "=Local"),
        Op::RemoveSheet {
            sheet: "removed".into(),
        },
    ] {
        workbook.apply(op).unwrap();
    }
    assert_eq!(
        workbook.cell(&sheet, 0, 1).unwrap().unwrap().value,
        Value::Number(70.0)
    );
    assert_eq!(
        workbook.cell(&sheet, 0, 2).unwrap().unwrap().value,
        Value::Error(FormulaError::Reference)
    );
}

fn refused_outline_and_split_operations(sheet: &str) -> Vec<Op> {
    use usual_core::{DataAxis, DataSortOptions, DataValidation, ValidationCriteria};
    vec![
        Op::SplitTextToColumns {
            sheet: sheet.into(),
            range: region(0, 0, 0, 0),
            delimiters: vec![],
            overwrite: true,
            options: usual_core::SplitOptions {
                fixed_widths: Some(vec![4, 2]),
                ..usual_core::SplitOptions::default()
            },
        },
        Op::SortData {
            sheet: sheet.into(),
            range: region(0, 0, 1, 0),
            options: DataSortOptions {
                axis: DataAxis::Rows,
                keys: vec![usual_core::DataSortKey {
                    index: 0,
                    order: usual_core::DataSortOrder::CustomList {
                        list: vec![],
                        ascending: true,
                    },
                }],
                has_header: false,
                case_sensitive: false,
            },
        },
        Op::GroupLines {
            sheet: sheet.into(),
            axis: DataAxis::Rows,
            start: 4,
            end: 2,
            id: "group".into(),
        },
        Op::GroupLines {
            sheet: sheet.into(),
            axis: DataAxis::Rows,
            start: 1,
            end: 2,
            id: String::new(),
        },
        Op::UngroupLines {
            sheet: sheet.into(),
            axis: DataAxis::Columns,
            start: 0,
            end: 3,
            id: "ungroup".into(),
        },
        Op::ClearOutline {
            sheet: "no-such-sheet".into(),
            axis: None,
        },
        Op::AutoOutline {
            sheet: sheet.into(),
            range: None,
            id: "auto".into(),
        },
        Op::PasteValidations {
            sheet: sheet.into(),
            at: usual_core::CellRef { row: 3, col: 3 },
            source: region(0, 0, 0, 0),
            validations: vec![usual_core::ClipboardValidation {
                range: region(0, 0, 2, 0),
                rule: DataValidation {
                    criteria: ValidationCriteria::Any,
                    ignore_blank: true,
                    in_cell_dropdown: true,
                    input_message: None,
                    error_alert: None,
                },
            }],
        },
    ]
}

fn refused_data_operations(sheet: &str) -> Vec<Op> {
    use usual_core::{
        DataAxis, DataSortOptions, DataValidation, OutlineGroup, SplitDelimiter, ValidationCriteria,
    };
    vec![
        Op::SortData {
            sheet: sheet.into(),
            range: region(0, 0, 1, 1),
            options: DataSortOptions {
                axis: DataAxis::Rows,
                keys: vec![],
                has_header: false,
                case_sensitive: false,
            },
        },
        Op::RemoveDuplicates {
            sheet: sheet.into(),
            range: region(0, 0, 1, 1),
            columns: vec![3],
            has_header: false,
        },
        Op::SetDataValidation {
            sheet: sheet.into(),
            range: region(0, 0, 0, 0),
            rule: Some(DataValidation {
                criteria: ValidationCriteria::Custom {
                    formula: "invalid".into(),
                },
                ignore_blank: true,
                in_cell_dropdown: true,
                input_message: None,
                error_alert: None,
            }),
        },
        Op::SplitTextToColumns {
            sheet: sheet.into(),
            range: region(0, 0, 0, 1),
            delimiters: vec![SplitDelimiter::Comma],
            overwrite: true,
            options: usual_core::SplitOptions::default(),
        },
        Op::FlashFill {
            sheet: sheet.into(),
            source: region(0, 0, 1, 0),
            output_column: 1,
        },
        Op::AddOutlineGroup {
            sheet: sheet.into(),
            group: OutlineGroup {
                id: String::new(),
                axis: DataAxis::Rows,
                start: 1,
                end: 4,
                collapsed: false,
            },
        },
        Op::RemoveOutlineGroup {
            sheet: sheet.into(),
            id: "absent".into(),
        },
        Op::SetOutlineCollapsed {
            sheet: sheet.into(),
            id: "absent".into(),
            collapsed: true,
        },
        Op::SetOutlineLevel {
            sheet: sheet.into(),
            axis: DataAxis::Columns,
            level: 0,
        },
    ]
}

#[test]
fn duplicate_removal_shrinks_a_table_and_preserves_cells_below_it() {
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    let area = region(0, 0, 3, 1);
    for op in [
        set(&sheet, 0, 0, "SKU"),
        set(&sheet, 1, 0, "12"),
        set(&sheet, 2, 0, "12"),
        set(&sheet, 3, 0, "90"),
        set(&sheet, 3, 1, "=A4+1"),
        set(&sheet, 4, 0, "outside"),
        Op::AddTable {
            sheet: sheet.clone(),
            id: "stock".into(),
            name: "Stock".into(),
            range: area,
            has_header: true,
        },
        Op::RemoveDuplicates {
            sheet: sheet.clone(),
            range: area,
            columns: vec![0],
            has_header: true,
        },
    ] {
        workbook.apply(op).unwrap();
    }
    assert_eq!(
        workbook.tables(&sheet).unwrap()[0].range,
        region(0, 0, 2, 1)
    );
    let formula = workbook.cell(&sheet, 2, 1).unwrap().unwrap();
    assert_eq!(formula.input, "=A3+1");
    assert_eq!(formula.value, Value::Number(91.0));
    assert_eq!(
        workbook.cell(&sheet, 4, 0).unwrap().unwrap().input,
        "outside"
    );
}

#[test]
fn validation_references_move_and_keep_their_relative_origin_after_a_partial_clear() {
    use usual_core::{
        CellRef, DataValidation, ValidationAlert, ValidationAlertStyle, ValidationCriteria,
    };
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        set(&sheet, 1, 0, "5"),
        Op::SetDataValidation {
            sheet: sheet.clone(),
            range: region(0, 1, 4, 1),
            rule: Some(DataValidation {
                criteria: ValidationCriteria::Custom {
                    formula: "=B1>A1".into(),
                },
                ignore_blank: true,
                in_cell_dropdown: true,
                input_message: None,
                error_alert: Some(ValidationAlert {
                    style: ValidationAlertStyle::Blocking,
                    message: None,
                }),
            }),
        },
        Op::SetDataValidation {
            sheet: sheet.clone(),
            range: region(0, 1, 0, 1),
            rule: None,
        },
        Op::InsertRows {
            sheet: sheet.clone(),
            at: 0,
            count: 1,
        },
    ] {
        workbook.apply(op).unwrap();
    }
    let at = CellRef { row: 2, col: 1 };
    let rule = workbook.data_validation(&sheet, at).unwrap().unwrap();
    assert_eq!(
        rule.criteria,
        ValidationCriteria::Custom {
            formula: "=B3>A3".into()
        }
    );
    let before = workbook.clone();
    assert_eq!(
        workbook.apply(set(&sheet, 2, 1, "3")),
        Err(Error::DataValidationFailed)
    );
    assert_eq!(workbook, before);
    workbook.apply(set(&sheet, 2, 1, "6")).unwrap();
    assert_eq!(workbook.cell(&sheet, 2, 1).unwrap().unwrap().input, "6");
}

#[test]
fn structural_validation_changes_rewrite_qualified_references() {
    use usual_core::{CellRef, DataValidation, ValidationCriteria};
    let mut workbook = Workbook::new();
    let sheet = first_sheet(&workbook);
    for op in [
        Op::AddSheet {
            id: "limits".into(),
            name: "Limits".into(),
        },
        set("limits", 0, 0, "8"),
        Op::SetDataValidation {
            sheet: sheet.clone(),
            range: region(0, 1, 3, 1),
            rule: Some(DataValidation {
                criteria: ValidationCriteria::Custom {
                    formula: "=B1>Limits!$A$1".into(),
                },
                ignore_blank: false,
                in_cell_dropdown: true,
                input_message: None,
                error_alert: None,
            }),
        },
        Op::RenameSheet {
            sheet: "limits".into(),
            name: "Budget Limits".into(),
        },
        Op::InsertRows {
            sheet: "limits".into(),
            at: 0,
            count: 1,
        },
    ] {
        workbook.apply(op).unwrap();
    }
    let at = CellRef { row: 2, col: 1 };
    let rule = workbook.data_validation(&sheet, at).unwrap().unwrap();
    assert_eq!(
        rule.criteria,
        ValidationCriteria::Custom {
            formula: "=B3>'Budget Limits'!$A$2".into()
        }
    );
    assert!(!workbook.validate_cell_input(&sheet, at, "5").unwrap().valid);
    assert!(
        workbook
            .validate_cell_input(&sheet, at, "10")
            .unwrap()
            .valid
    );
}

fn refused_component_operations(sheet: &str) -> Vec<Op> {
    use usual_core::{
        Component, ComponentFallback, ComponentImage, ComponentPlacement, ImageFormat,
        MAX_COMPONENT_HTML_BYTES,
    };
    let base = |id: &str| Component {
        id: id.into(),
        title: "Card".into(),
        placement: ComponentPlacement::InRange {
            range: region(0, 0, 2, 2),
        },
        html: "<p>hi</p>".into(),
        libs: Vec::new(),
        fallback: None,
    };
    let set_comp = |component| Op::SetComponent {
        sheet: sheet.into(),
        component,
    };
    vec![
        Op::SetComponent {
            sheet: "missing".into(),
            component: base("c1"),
        },
        set_comp(base("")),
        set_comp(Component {
            title: "   ".into(),
            ..base("c1")
        }),
        set_comp(Component {
            placement: ComponentPlacement::InRange {
                range: region(3, 0, 1, 2),
            },
            ..base("c1")
        }),
        set_comp(Component {
            placement: ComponentPlacement::InRange {
                range: region(0, 0, 0, MAX_COLS),
            },
            ..base("c1")
        }),
        set_comp(Component {
            html: "a".repeat(MAX_COMPONENT_HTML_BYTES + 1),
            ..base("c1")
        }),
        set_comp(Component {
            libs: vec!["bad lib".into()],
            ..base("c1")
        }),
        set_comp(Component {
            fallback: Some(ComponentFallback {
                alt_text: "bad".into(),
                image: Some(ComponentImage {
                    format: ImageFormat::Png,
                    bytes: b"not a png".to_vec(),
                }),
            }),
            ..base("c1")
        }),
        Op::MoveComponent {
            sheet: sheet.into(),
            id: "nope".into(),
            placement: ComponentPlacement::InRange {
                range: region(0, 0, 1, 1),
            },
        },
        Op::SetComponentFallback {
            sheet: sheet.into(),
            id: "nope".into(),
            fallback: None,
        },
        Op::RemoveComponent {
            sheet: sheet.into(),
            id: "nope".into(),
        },
    ]
}

fn sample_component() -> usual_core::Component {
    use usual_core::{Component, ComponentFallback, ComponentPlacement};
    Component {
        id: "dash-1".into(),
        title: "Dashboard".into(),
        placement: ComponentPlacement::InRange {
            range: region(2, 2, 5, 5),
        },
        html: "<div>hello</div>".into(),
        libs: vec!["d3".into()],
        fallback: Some(ComponentFallback {
            alt_text: "Dashboard fallback".into(),
            image: None,
        }),
    }
}

#[test]
fn components_follow_row_moves_and_updates() {
    use usual_core::{ComponentFallback, ComponentPlacement};

    let mut workbook = Workbook::new();
    let s1 = first_sheet(&workbook);
    workbook
        .apply(Op::AddSheet {
            id: "s2".into(),
            name: "Data".into(),
        })
        .unwrap();
    let comp = sample_component();
    workbook
        .apply(Op::SetComponent {
            sheet: s1.clone(),
            component: comp.clone(),
        })
        .unwrap();
    assert!(matches!(
        workbook.apply(Op::SetComponent {
            sheet: "s2".into(),
            component: comp,
        }),
        Err(Error::DuplicateId {
            kind: "component",
            ..
        })
    ));

    workbook
        .apply(Op::InsertRows {
            sheet: s1.clone(),
            at: 0,
            count: 2,
        })
        .unwrap();
    let items = workbook.components(&s1).unwrap();
    assert_eq!(
        items[0].placement,
        ComponentPlacement::InRange {
            range: region(4, 2, 7, 5)
        }
    );

    workbook
        .apply(Op::MoveComponent {
            sheet: s1.clone(),
            id: "dash-1".into(),
            placement: ComponentPlacement::InRange {
                range: region(1, 1, 3, 3),
            },
        })
        .unwrap();
    workbook
        .apply(Op::SetComponentFallback {
            sheet: s1.clone(),
            id: "dash-1".into(),
            fallback: Some(ComponentFallback {
                alt_text: "Updated".into(),
                image: None,
            }),
        })
        .unwrap();
    let updated = &workbook.components(&s1).unwrap()[0];
    assert_eq!(updated.fallback.as_ref().unwrap().alt_text, "Updated");

    workbook
        .apply(Op::DeleteRows {
            sheet: s1.clone(),
            start: 1,
            end: 3,
        })
        .unwrap();
    assert!(workbook.components(&s1).unwrap().is_empty());
}

#[test]
fn rows_or_columns_that_would_push_a_component_off_the_sheet_are_refused() {
    use usual_core::{ComponentPlacement, MAX_ROWS};

    let mut workbook = Workbook::new();
    let s1 = first_sheet(&workbook);
    let mut component = sample_component();
    component.placement = ComponentPlacement::InRange {
        range: region(MAX_ROWS - 3, MAX_COLS - 3, MAX_ROWS - 1, MAX_COLS - 1),
    };
    workbook
        .apply(Op::SetComponent {
            sheet: s1.clone(),
            component,
        })
        .unwrap();
    let before = workbook.clone();
    for op in [
        Op::InsertRows {
            sheet: s1.clone(),
            at: 0,
            count: 1,
        },
        Op::InsertColumns {
            sheet: s1.clone(),
            at: MAX_COLS - 2,
            count: 1,
        },
    ] {
        assert_eq!(workbook.apply(op).unwrap_err(), Error::CellsOffSheet);
        assert_eq!(workbook, before);
    }
    // Deleting rows above it moves it up, as before.
    workbook
        .apply(Op::DeleteRows {
            sheet: s1.clone(),
            start: 0,
            end: 0,
        })
        .unwrap();
    assert_eq!(
        workbook.components(&s1).unwrap()[0].placement,
        ComponentPlacement::InRange {
            range: region(MAX_ROWS - 4, MAX_COLS - 3, MAX_ROWS - 2, MAX_COLS - 1)
        }
    );
}

#[test]
fn a_component_s_bindings_made_before_they_were_taken_out_are_dropped_as_it_is_read() {
    // Decision 0026: a change kept from before then still applies, without its bindings.
    let mut workbook = Workbook::new();
    let s1 = first_sheet(&workbook);
    let stored: Op = serde_json::from_value(serde_json::json!({ "type": "setComponent",
        "sheet": s1, "component": { "id": "k1", "title": "Card",
            "placement": { "type": "inRange",
                "range": { "startRow": 0, "startCol": 0, "endRow": 2, "endCol": 2 } },
            "html": "<p>hi</p>",
            "bindings": [{ "name": "data", "source": { "sheet": "gone",
                "range": { "startRow": 0, "startCol": 0, "endRow": 5, "endCol": 1 } } }] } }))
    .unwrap();
    workbook.apply(stored).unwrap();
    let component = &workbook.components(&s1).unwrap()[0];
    assert_eq!(component.html, "<p>hi</p>");
    let written = serde_json::to_value(component).unwrap();
    assert!(written.get("bindings").is_none(), "{written}");
}

#[test]
fn components_follow_sheet_duplication_and_removal() {
    let mut workbook = Workbook::new();
    let s1 = first_sheet(&workbook);
    for op in [
        Op::AddSheet {
            id: "s2".into(),
            name: "Data".into(),
        },
        Op::SetComponent {
            sheet: s1.clone(),
            component: sample_component(),
        },
        Op::DuplicateSheet {
            sheet: s1.clone(),
            id: "s1-copy".into(),
        },
    ] {
        workbook.apply(op).unwrap();
    }
    let copied = workbook.components("s1-copy").unwrap();
    assert_eq!(copied.len(), 1);
    assert_ne!(copied[0].id, "dash-1");

    workbook
        .apply(Op::RemoveSheet {
            sheet: "s1-copy".into(),
        })
        .unwrap();
    assert_eq!(workbook.components(&s1).unwrap().len(), 1);
}
