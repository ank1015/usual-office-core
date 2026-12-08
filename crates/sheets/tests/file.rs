use usual_sheets::file::{self, VERSION};
use usual_sheets::{Error, Op, Value, Workbook};

#[test]
fn a_workbook_comes_back_from_its_file_the_same() {
    let mut workbook = Workbook::new();
    let sheet = workbook.sheets()[0].id.clone();
    for (row, col, input) in [(0, 0, "a"), (5, 3, "-2e3"), (1_000_000, 16_000, "far")] {
        workbook
            .apply(Op::SetCell {
                sheet: sheet.clone(),
                row,
                col,
                input: input.into(),
            })
            .unwrap();
    }
    workbook
        .apply(Op::AddSheet {
            id: "two".into(),
            name: "Two".into(),
        })
        .unwrap();
    let json = file::to_json(&workbook);
    assert_eq!(file::from_json(&json).unwrap(), workbook);
    // Written twice, it is the same bytes.
    assert_eq!(file::to_json(&file::from_json(&json).unwrap()), json);
}

#[test]
fn a_newer_file_is_refused() {
    let json = format!(
        r#"{{"format":"usual-office/workbook","version":{},"sheets":[]}}"#,
        VERSION + 1
    );
    assert_eq!(
        file::from_json(&json),
        Err(Error::NewerFile {
            version: VERSION + 1
        })
    );
}

#[test]
fn what_is_not_a_workbook_is_refused() {
    let broken = [
        "",
        "[]",
        r#"{"format":"something/else","version":1,"sheets":[]}"#,
        r#"{"format":"usual-office/workbook","sheets":[]}"#,
        r#"{"format":"usual-office/workbook","version":0,"sheets":[]}"#,
        r#"{"format":"usual-office/workbook","version":1,"sheets":[]}"#,
        r#"{"format":"usual-office/workbook","version":1,"sheets":[{"id":"a","name":"A","cells":[{"row":0,"col":99999,"input":"x"}]}]}"#,
        r#"{"format":"usual-office/workbook","version":1,"sheets":[{"id":"a","name":"A","cells":[]},{"id":"a","name":"B","cells":[]}]}"#,
        r#"{"format":"usual-office/workbook","version":1,"sheets":[{"id":"a","name":"A","cells":[]}],"extra":1}"#,
    ];
    for json in broken {
        assert!(
            matches!(file::from_json(json), Err(Error::InvalidFile(_))),
            "{json}"
        );
    }
}

#[test]
fn the_file_keeps_sheet_state_and_the_new_outer_edges_after_shrink() {
    let json = include_str!("fixtures/grid.json");
    let workbook = file::from_json(json).unwrap();
    let sheets = workbook.sheets();
    assert_eq!(sheets[0].name, "Budget");
    assert!(sheets[0].hidden);
    assert_eq!(sheets[0].color.as_deref(), Some("#11a65d"));
    assert_eq!(sheets[1].name, "Notes");
    assert!(!sheets[1].hidden);
    let id = &sheets[0].id;
    let layout = workbook.layout(id).unwrap();
    assert_eq!(
        (layout.row_count, layout.column_count),
        (usual_sheets::MAX_ROWS, usual_sheets::MAX_COLS)
    );
    assert_eq!((layout.frozen_rows, layout.frozen_columns), (2, 1));
    assert_eq!(layout.rows[0].height, Some(48));
    assert_eq!(layout.rows[0].hidden, Some(true));
    assert_eq!(layout.columns[0].width, Some(150));
    assert_eq!(layout.columns[0].hidden, Some(true));
    assert_eq!(workbook.cell(id, 0, 1).unwrap().unwrap().input, "1200");
    assert_eq!(workbook.formats(id).unwrap().len(), 6);
    assert_eq!(workbook.merges(id).unwrap().len(), 1);
    let edges = workbook.borders(id).unwrap();
    assert_eq!(edges.horizontal.len(), 20);
    assert_eq!(edges.vertical.len(), 20);
    let outer = edges.horizontal.last().unwrap();
    assert_eq!((outer.row, outer.col), (5, 3));
    let outer = edges.vertical.last().unwrap();
    assert_eq!((outer.row, outer.col), (4, 4));
    let written = file::to_json(&workbook);
    let current: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(current["version"], VERSION);
    assert_eq!(
        current,
        serde_json::from_str::<serde_json::Value>(json).unwrap()
    );
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn the_file_keeps_links_comments_the_filter_tables_and_charts() {
    let json = include_str!("fixtures/objects.json");
    let workbook = file::from_json(json).unwrap();
    let sheets = workbook.sheets();
    assert_eq!(sheets[0].name, "Sales");
    assert!(sheets[1].hidden);
    let id = &sheets[0].id;
    let links = workbook.links(id).unwrap();
    assert_eq!(links.len(), 2);
    assert_eq!(links[0].url, "https://example.com/jan");
    assert_eq!(
        workbook.cell(id, 1, 3).unwrap().unwrap().input,
        "Jan report"
    );
    let comments = workbook.comments(id).unwrap();
    assert_eq!(comments.len(), 2);
    assert_eq!(comments[0].id, "c3");
    assert!(!comments[0].resolved);
    assert!(comments[1].resolved);
    assert_eq!(comments[1].messages[1].edited_at, Some(1_764_000_120_000.0));
    let filter = workbook.filter(id).unwrap().unwrap();
    assert_eq!(filter.criteria.len(), 2);
    // Row 3 is "n/a"; rows 2 and 3 have no fill.
    assert_eq!(workbook.filtered_rows(id).unwrap(), [2, 3]);
    let tables = workbook.tables(id).unwrap();
    let names: Vec<_> = tables[0].columns.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["Region", "Target"]);
    assert_eq!(tables[0].style.color.as_deref(), Some("#0b8043"));
    let names: Vec<_> = tables[1].columns.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["Column 1", "Amount"]);
    let charts = workbook.charts(id).unwrap();
    assert_eq!(charts.len(), 2);
    let data = workbook.chart_data(id, "ch1").unwrap();
    assert_eq!(data.labels, ["Jan"], "the filter's rows are left out");
    assert_eq!(data.series[1].name.as_deref(), Some("South"));
    let pie = workbook.chart_data(id, "ch2").unwrap();
    assert_eq!(pie.series[0].values, [Some(5.0), Some(6.0)]);
    let written = file::to_json(&workbook);
    let current: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(current["version"], VERSION);
    assert_eq!(
        current,
        serde_json::from_str::<serde_json::Value>(json).unwrap()
    );
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn the_file_keeps_the_customized_look_of_its_charts() {
    use usual_sheets::{LabelPosition, PieLabel, PointShape, TrendlineKind};
    let json = include_str!("fixtures/chart-options.json");
    let workbook = file::from_json(json).unwrap();
    let id = &workbook.sheets()[0].id;
    let charts = workbook.charts(id).unwrap();
    let combo = &charts[0].spec;
    assert_eq!(combo.font.as_deref(), Some("Georgia"));
    assert_eq!(combo.border.as_deref(), Some("#dadce0"));
    assert!(combo.horizontal_axis.reverse && combo.horizontal_axis.gridlines.major_ticks);
    assert_eq!(
        (combo.vertical_axis.min, combo.vertical_axis.max),
        (Some(2.5), Some(40.5))
    );
    assert_eq!(combo.vertical_axis.gridlines.minor_count, Some(4));
    assert!(combo.right_vertical_axis.log_scale);
    assert_eq!(combo.right_vertical_axis.gridlines.major, Some(false));
    let labels = combo.series[0].data_labels.as_ref().unwrap();
    assert_eq!(labels.position, LabelPosition::OutsideEnd);
    assert_eq!(
        combo.series[0].trendline.as_ref().unwrap().kind,
        TrendlineKind::Linear
    );
    assert_eq!(combo.series[1].point_shape, Some(PointShape::Diamond));
    assert_eq!(combo.series[1].line_width, Some(4));
    let pie = &charts[1].spec;
    assert_eq!((pie.pie_label, pie.hole), (PieLabel::Value, Some(40)));
    let written = file::to_json(&workbook);
    let current: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(current["version"], VERSION);
    assert_eq!(
        current,
        serde_json::from_str::<serde_json::Value>(json).unwrap()
    );
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn the_file_keeps_its_date_conditions_counted_from_today() {
    use usual_sheets::{Condition, RelativeDate};
    let json = include_str!("fixtures/relative-dates.json");
    let workbook = file::from_json(json).unwrap();
    let id = &workbook.sheets()[0].id;
    let filter = workbook.filter(id).unwrap().unwrap();
    let column = filter.criteria.iter().find(|c| c.column == 0).unwrap();
    assert_eq!(
        column.criteria.condition,
        Some(Condition::DateIsRelative {
            date: RelativeDate::PastWeek
        })
    );
    let written = file::to_json(&workbook);
    let upgraded: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(upgraded["version"], VERSION);
    assert_eq!(
        upgraded,
        serde_json::from_str::<serde_json::Value>(json).unwrap()
    );
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn the_file_refuses_a_look_that_operations_could_not_make() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/chart-options.json")).unwrap();
    let combo = "/sheets/0/charts/0/spec";
    for (path, bad) in [
        ("font", serde_json::json!("")),
        ("border", serde_json::json!("grey")),
        ("verticalAxis/min", serde_json::json!(50)),
        ("verticalAxis/gridlines/minorCount", serde_json::json!(0)),
        ("verticalAxis/extra", serde_json::json!(1)),
        ("rightVerticalAxis/min", serde_json::json!(-1)),
        ("series/0/dataLabels/position", serde_json::json!("nowhere")),
        ("series/0/trendline/kind", serde_json::json!("cubic")),
        ("series/1/trendline/period", serde_json::json!(1)),
        ("series/1/pointShape", serde_json::json!("heart")),
        ("series/1/lineWidth", serde_json::json!(40)),
        ("hole", serde_json::json!(95)),
        ("pieLabel", serde_json::json!("name")),
    ] {
        let mut file = fixture.clone();
        let (parent, key) = path.rsplit_once('/').unwrap_or(("", path));
        let at = if parent.is_empty() {
            combo.to_owned()
        } else {
            format!("{combo}/{parent}")
        };
        file.pointer_mut(&at)
            .unwrap()
            .as_object_mut()
            .unwrap()
            .insert(key.into(), bad);
        assert!(
            matches!(
                file::from_json(&file.to_string()),
                Err(Error::InvalidFile(_))
            ),
            "{path}"
        );
    }
}

#[test]
fn the_file_refuses_objects_that_operations_could_not_make() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/objects.json")).unwrap();
    let sales = "/sheets/0";
    for (path, bad) in [
        ("links/0/url", serde_json::json!("javascript:alert(1)")),
        ("links/0/row", serde_json::json!(1_048_576)),
        ("comments/0/id", serde_json::json!("other")),
        ("comments/0/messages", serde_json::json!([])),
        ("comments/1/id", serde_json::json!("c1")),
        ("comments/1/messages/0/id", serde_json::json!("c1")),
        ("comments/0/messages/0/at", serde_json::json!(-5)),
        ("comments/0/messages/1/editedAt", serde_json::json!(-5)),
        ("comments/0/row", serde_json::json!(1_048_576)),
        ("filter/range/endRow", serde_json::json!(1_048_576)),
        ("filter/criteria/0/column", serde_json::json!(4)),
        (
            "filter/criteria/0/criteria/condition",
            serde_json::json!({"type": "customFormula", "formula": "no"}),
        ),
        (
            "filter/criteria/0/criteria/color/color",
            serde_json::json!("x"),
        ),
        ("tables/1/name", serde_json::json!("targets")),
        ("tables/1/id", serde_json::json!("t1")),
        ("tables/1/range/endRow", serde_json::json!(2)),
        ("tables/1/range/endCol", serde_json::json!(2)),
        ("tables/0/columns/0/name", serde_json::json!("Named")),
        ("tables/0/name", serde_json::json!("A1")),
        ("charts/1/id", serde_json::json!("ch1")),
        ("charts/0/width", serde_json::json!(0)),
        ("charts/0/anchor/row", serde_json::json!(1_048_576)),
        (
            "charts/0/spec/series/0/range/sheet",
            serde_json::json!("gone"),
        ),
        (
            "charts/0/spec/series/0/range/range/endCol",
            serde_json::json!(2),
        ),
        ("charts/0/spec/kind", serde_json::json!("unknown")),
        ("charts/0/spec/extra", serde_json::json!(1)),
    ] {
        let mut file = fixture.clone();
        let (parent, key) = path.rsplit_once('/').unwrap();
        let parent = file.pointer_mut(&format!("{sales}/{parent}")).unwrap();
        if let Some(map) = parent.as_object_mut() {
            map.insert(key.into(), bad);
        } else {
            parent[key.parse::<usize>().unwrap()] = bad;
        }
        assert!(
            matches!(
                file::from_json(&file.to_string()),
                Err(Error::InvalidFile(_))
            ),
            "{path}"
        );
    }
}

#[test]
fn the_file_refuses_impossible_workbook_states() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/grid.json")).unwrap();
    for (path, bad) in [
        ("/sheets/1/hidden", serde_json::json!(true)),
        ("/sheets/0/layout/rowCount", serde_json::json!(5)),
        ("/sheets/0/layout/frozenColumns", serde_json::json!(16_385)),
        ("/sheets/0/cells/0/row", serde_json::json!(1_048_576)),
        (
            "/sheets/0/cells/0",
            serde_json::json!({"row": 1, "col": 3, "input": "covered"}),
        ),
        (
            "/sheets/0/horizontal/0/range/endRow",
            serde_json::json!(1_048_577),
        ),
        ("/sheets/0/formats/0/value/fontSize", serde_json::json!(0)),
    ] {
        let mut file = fixture.clone();
        // `fontSize` is optional so its slot need not exist in the fixture.
        if let Some((parent, key)) = path.rsplit_once('/') {
            let parent = file.pointer_mut(parent).unwrap();
            if let Some(map) = parent.as_object_mut() {
                map.insert(key.into(), bad);
            } else {
                parent[key.parse::<usize>().unwrap()] = bad;
            }
        }
        assert!(
            matches!(
                file::from_json(&file.to_string()),
                Err(Error::InvalidFile(_))
            ),
            "{path}"
        );
    }
}

#[test]
fn the_file_keeps_home_formats_notes_rules_table_style_and_filter_sort() {
    let fixture = include_str!("fixtures/home.json");
    let workbook = file::from_json(fixture).unwrap();
    let sheet = &workbook.sheets()[0].id;
    assert_eq!(workbook.notes(sheet).unwrap()[0].text, "Carry over");
    let formatting = workbook.format(sheet, 0, 0).unwrap();
    assert_eq!(formatting.indent, Some(2));
    assert_eq!(formatting.double_underline, Some(true));
    assert_eq!(
        formatting.baseline,
        Some(usual_sheets::Baseline::Superscript)
    );
    assert_eq!(workbook.conditional_rules(sheet).unwrap()[0].id, "positive");
    assert_eq!(
        workbook.tables(sheet).unwrap()[0]
            .style
            .preset
            .unwrap()
            .index,
        12
    );
    assert!(
        !workbook
            .filter(sheet)
            .unwrap()
            .unwrap()
            .sort
            .unwrap()
            .ascending
    );
    let saved = file::to_json(&workbook);
    assert_eq!(file::from_json(&saved).unwrap(), workbook);
}

#[test]
fn the_file_preserves_the_insert_objects() {
    let fixture = include_str!("fixtures/insert.json");
    let workbook = file::from_json(fixture).unwrap();
    let sheet = &workbook.sheets()[0].id;
    assert_eq!(workbook.format(sheet, 0, 5).unwrap().checkbox, Some(true));
    assert_eq!(workbook.drawings(sheet).unwrap()[0].id, "d1");
    assert_eq!(
        workbook.pivot_data(sheet, "p1").unwrap().grand_totals,
        [Some(42.0)]
    );
    assert_eq!(workbook.slicers(sheet).unwrap()[0].pivots, ["p1"]);
    assert_eq!(
        workbook.charts(sheet).unwrap()[0].spec.kind,
        usual_sheets::ChartKind::Histogram
    );
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );
}

#[test]
fn the_file_preserves_layout_names_and_calculation_mode() {
    use usual_sheets::{CalculationMode, PaperSize, PrintColor};

    let fixture = include_str!("fixtures/calculation.json");
    let workbook = file::from_json(fixture).unwrap();
    let page = workbook.page_layout("sheet-1").unwrap();
    assert_eq!(page.setup.paper, PaperSize::A4);
    assert_eq!(page.setup.color, PrintColor::BlackAndWhite);
    assert_eq!(page.row_breaks, [2]);
    assert!(page.right_to_left);
    assert_eq!(workbook.calculation_mode(), CalculationMode::Manual);
    assert_eq!(workbook.defined_names()[0].name, "Rate");
    assert_eq!(
        workbook.cell("sheet-1", 0, 1).unwrap().unwrap().value,
        Value::Number(8.0)
    );
    let saved = file::to_json(&workbook);
    assert_eq!(file::from_json(&saved).unwrap(), workbook);

    let previous = file::from_json(include_str!("fixtures/insert.json")).unwrap();
    assert_eq!(
        previous.page_layout(&previous.sheets()[0].id).unwrap(),
        &usual_sheets::PageLayout::default()
    );
    assert_eq!(previous.calculation_mode(), CalculationMode::Automatic);
}

#[test]
fn the_file_keeps_validation_and_outline_visibility_separate() {
    use usual_sheets::CellRef;

    let fixture = include_str!("fixtures/validation.json");
    let mut workbook = file::from_json(fixture).unwrap();
    assert_eq!(workbook.outline_groups("sheet-1").unwrap()[0].id, "budget");
    let at = CellRef { row: 0, col: 1 };
    assert!(
        !workbook
            .validate_cell_input("sheet-1", at, "-1")
            .unwrap()
            .valid
    );
    assert_eq!(
        workbook.cell("sheet-1", 0, 1).unwrap().unwrap().input,
        "retained invalid input"
    );
    let expanded = Op::SetOutlineCollapsed {
        sheet: "sheet-1".into(),
        id: "budget".into(),
        collapsed: false,
    };
    workbook.apply(expanded).unwrap();
    assert_eq!(
        workbook
            .layout("sheet-1")
            .unwrap()
            .rows
            .iter()
            .map(|row| row.row)
            .collect::<Vec<_>>(),
        [2]
    );
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );
}

#[test]
fn the_file_keeps_excel_rules_scoped_names_and_page_fitting() {
    use usual_sheets::{
        CellRef, ConditionalEffect, DrawingContent, PageMargins, PageScale, ValidationAlertStyle,
        ValidationCriteria,
    };

    let fixture = include_str!("fixtures/names-and-rules.json");
    let workbook = file::from_json(fixture).unwrap();
    let rules = workbook.conditional_rules("sheet-1").unwrap();
    assert!(rules[0].stop_if_true);
    assert!(matches!(
        rules[0].effect,
        ConditionalEffect::CellValue { .. }
    ));
    assert!(matches!(
        rules[6].effect,
        ConditionalEffect::Icons {
            icon_only: true,
            ..
        }
    ));
    // The sheet's own Target (B2, 120) comes before the workbook's (50).
    assert_eq!(
        workbook.cell("sheet-1", 3, 1).unwrap().unwrap().value,
        Value::Number(240.0)
    );
    assert_eq!(
        workbook.cell("sheet-1", 4, 1).unwrap().unwrap().value,
        Value::Number(121.0)
    );
    let names = workbook.defined_names();
    assert_eq!(names[1].scope.as_deref(), Some("sheet-1"));
    let region = workbook
        .data_validation("sheet-1", CellRef { row: 1, col: 0 })
        .unwrap()
        .unwrap();
    assert!(!region.in_cell_dropdown);
    assert_eq!(
        region.error_alert.unwrap().style,
        ValidationAlertStyle::Information
    );
    let notes = workbook
        .data_validation("sheet-1", CellRef { row: 1, col: 2 })
        .unwrap()
        .unwrap();
    assert_eq!(notes.criteria, ValidationCriteria::Any);
    let DrawingContent::Picture { asset, .. } = &workbook.drawings("sheet-1").unwrap()[0].content
    else {
        panic!("a picture");
    };
    assert!(
        workbook
            .assets()
            .get(asset)
            .unwrap()
            .starts_with(b"\x89PNG")
    );
    let setup = workbook.page_layout("sheet-1").unwrap().setup;
    assert!(matches!(setup.margins, PageMargins::Custom { .. }));
    assert_eq!(
        setup.scale,
        PageScale::FitTo {
            width: 1,
            height: 0
        }
    );
    let saved = file::to_json(&workbook);
    assert_eq!(file::from_json(&saved).unwrap(), workbook);
}

#[test]
fn the_file_keeps_relative_names_and_names_with_a_backslash() {
    let workbook = file::from_json(include_str!("fixtures/relative-names.json")).unwrap();
    let value = |row, col| workbook.cell("sheet-1", row, col).unwrap().unwrap().value;
    // Prior, defined at B2 as =A2, is the cell to the left of the one using it.
    assert_eq!(value(1, 1), Value::Number(10.0));
    assert_eq!(value(2, 1), Value::Number(12.0));
    assert_eq!(value(0, 2), Value::Number(0.2));
    let names = workbook.defined_names();
    assert_eq!(names[0].name, r"\Tax");
    assert_eq!(
        names[1].anchor,
        Some(usual_sheets::CellRef { row: 1, col: 1 })
    );
    let saved = file::to_json(&workbook);
    assert_eq!(file::from_json(&saved).unwrap(), workbook);
}

/// CHANGE-ASSET-001: a file from before assets holds a picture's bytes, as base64. Read, the
/// workbook keeps them and the picture names them; written, the file holds the name.
#[test]
fn change_asset_001_an_old_file_s_picture_bytes_move_beside_the_content() {
    let mut old: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/insert.json")).unwrap();
    let png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2];
    old["sheets"][0]["insert"]["drawings"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({
            "id": "photo",
            "placement": { "type": "inCell", "cell": { "row": 9, "col": 0 } },
            "content": { "type": "picture", "format": "png", "bytes": "iVBORw0KGgoAAQI=" },
        }));
    let workbook = file::from_json(&old.to_string()).unwrap();
    let sheet = &workbook.sheets()[0].id;
    let drawing = &workbook.drawings(sheet).unwrap()[1];
    // `shasum -a 256` of the bytes.
    let id = "575618f7265d4054e10d1d1ff3c5a30de3779222c87de93ea28f2436065ef142";
    let usual_sheets::DrawingContent::Picture { asset, .. } = &drawing.content else {
        panic!("a picture");
    };
    assert_eq!(asset, id);
    assert_eq!(workbook.assets().get(id), Some(&png[..]));
    let saved = file::to_json(&workbook);
    assert!(saved.contains(&format!("\"asset\":\"{id}\"")));
    assert!(!saved.contains("iVBORw0KGgoAAQI="));

    // Without the bytes, the file names them; they come back with the file written with them.
    let bare = file::from_json(&saved).unwrap();
    assert!(bare.assets().is_empty());
    assert_eq!(bare, workbook);
    // A picture it opened naming, removed, is put back by undo though its bytes never came.
    let mut undone = bare.clone();
    let removed = undone
        .apply_ops_with_reverse(vec![usual_sheets::Op::RemoveDrawing {
            sheet: sheet.clone(),
            id: "photo".into(),
        }])
        .unwrap();
    undone.apply_ops_with_reverse(removed.reverse).unwrap();
    assert_eq!(undone, bare);
    let carried = file::to_json_with_assets(&workbook);
    assert!(carried.contains(&format!("\"assets\":{{\"{id}\":\"iVBORw0KGgoAAQI=\"}}")));
    assert_eq!(
        file::from_json(&carried).unwrap().assets().get(id),
        Some(&png[..])
    );
    assert!(file::from_json(&carried.replace("iVBORw0KGgoAAQI=", "iVBORw0KGgoAAQM=")).is_err());
}

/// CHANGE-ASSET-001: a picture is set only after its bytes are added, and they are checked
/// against its format; an operation never carries the bytes themselves.
#[test]
fn change_asset_001_a_picture_is_set_only_after_its_bytes_are_added() {
    use usual_sheets::{ImageFormat, Op};
    let png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2];
    let id = "575618f7265d4054e10d1d1ff3c5a30de3779222c87de93ea28f2436065ef142";
    let set = |asset: &str| -> Op {
        serde_json::from_value(
            serde_json::json!({ "type": "setDrawing", "sheet": "sheet-1",
            "drawing": { "id": "photo",
                "placement": { "type": "inCell", "cell": { "row": 0, "col": 0 } },
                "content": { "type": "picture", "format": "png", "asset": asset } } }),
        )
        .unwrap()
    };
    let mut workbook = usual_sheets::Workbook::new();
    assert!(workbook.apply(set(id)).is_err());
    assert!(workbook.drawings("sheet-1").unwrap().is_empty());
    assert!(workbook.add_asset(&png, ImageFormat::Gif).is_err());
    assert_eq!(workbook.add_asset(&png, ImageFormat::Png).unwrap(), id);
    workbook.apply(set(id)).unwrap();
    assert_eq!(workbook.asset_ids().into_iter().collect::<Vec<_>>(), [id]);
    let inline = serde_json::from_value::<Op>(serde_json::json!({ "type": "setDrawing",
        "sheet": "sheet-1", "drawing": { "id": "photo",
            "placement": { "type": "inCell", "cell": { "row": 0, "col": 0 } },
            "content": { "type": "picture", "format": "png", "bytes": "iVBORw0KGgoAAQI=" } } }));
    assert!(inline.is_err());
}

#[test]
fn the_file_keeps_print_titles_headers_footers_and_page_order() {
    use usual_sheets::{LineSpan, PageOrder};

    let fixture = include_str!("fixtures/printing.json");
    let workbook = file::from_json(fixture).unwrap();
    let layout = workbook.page_layout("sheet-1").unwrap();
    assert_eq!(
        layout.print_titles.columns,
        Some(LineSpan { start: 0, end: 1 })
    );
    assert_eq!(layout.header_footer.footer.center, "Page &P of &N");
    assert!(layout.header_footer.different_first);
    assert_eq!(layout.setup.page_order, PageOrder::OverThenDown);
    // A choice stored before Excel's defaults keeps its value.
    assert!(layout.setup.gridlines);
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );

    let previous = file::from_json(include_str!("fixtures/names-and-rules.json")).unwrap();
    assert!(!previous.page_layout("sheet-2").unwrap().setup.gridlines);
}

#[test]
fn the_file_keeps_turned_drawings_and_the_pivot_s_shown_values_and_order() {
    let fixture = include_str!("fixtures/drawing-and-pivot.json");
    let workbook = file::from_json(fixture).unwrap();
    let drawings = workbook.drawings("sheet-1").unwrap();
    assert!((drawings[0].rotation - 45.0).abs() < f64::EPSILON);
    assert!(drawings[0].lock_aspect && !drawings[0].flip_horizontal);
    assert!(drawings[1].flip_horizontal && drawings[1].flip_vertical);
    // The table's slicer selects Games: Books' row is hidden.
    assert_eq!(
        workbook.slicers("sheet-1").unwrap()[0].table.as_deref(),
        Some("t1")
    );
    assert_eq!(workbook.filtered_rows("sheet-1").unwrap(), [1]);
    let pivot = &workbook.pivot_tables("sheet-1").unwrap()[0];
    assert_eq!(pivot.measures[0].name.as_deref(), Some("Share"));
    let data = workbook.pivot_data("sheet-1", "p1").unwrap();
    // Sorted by Share, largest first, as fractions of the grand total.
    assert_eq!(
        data.row_labels,
        [[Value::Text("Games".into())], [Value::Text("Books".into())]]
    );
    assert_eq!(data.values, [[Some(0.75)], [Some(0.25)]]);
    assert_eq!(data.grand_totals, [Some(1.0)]);
    let saved = file::to_json(&workbook);
    assert_eq!(file::from_json(&saved).unwrap(), workbook);
}

#[test]
fn the_file_keeps_runs_of_rows_and_columns_on_a_sheet_of_excel_s_size() {
    let fixture = include_str!("fixtures/axis-runs.json");
    let workbook = file::from_json(fixture).unwrap();
    let layout = workbook.layout("sheet-1").unwrap();
    assert_eq!(
        (layout.row_count, layout.column_count),
        (usual_sheets::MAX_ROWS, usual_sheets::MAX_COLS)
    );
    // Every row is 24 high but row 4, which is 40: three entries, not a million.
    assert_eq!(layout.rows.len(), 3);
    assert_eq!(
        (
            layout.rows[2].row,
            layout.rows[2].end,
            layout.rows[2].height
        ),
        (4, Some(1_048_575), Some(24))
    );
    assert_eq!((layout.columns[0].col, layout.columns[0].end), (2, Some(4)));
    assert_eq!(
        workbook
            .cell("sheet-1", 1_048_575, 16_383)
            .unwrap()
            .unwrap()
            .input,
        "last"
    );
    let saved = file::to_json(&workbook);
    let current = serde_json::from_str::<serde_json::Value>(&saved).unwrap();
    assert_eq!(current["version"], VERSION);
    assert_eq!(
        current,
        serde_json::from_str::<serde_json::Value>(fixture).unwrap()
    );
}

#[test]
fn the_file_keeps_the_pivot_s_value_filters() {
    use usual_sheets::{PivotTopBy, PivotValueCondition, Value};

    let fixture = include_str!("fixtures/pivot-filters.json");
    let workbook = file::from_json(fixture).unwrap();
    let pivot = &workbook.pivot_tables("sheet-1").unwrap()[0];
    assert_eq!(pivot.value_filters.len(), 2);
    assert_eq!(
        pivot.value_filters[0].condition,
        PivotValueCondition::Top {
            count: 1.0,
            by: PivotTopBy::Items,
            bottom: false
        }
    );
    // East is 40 and West 60, both over 35; the largest rep of each: Bob 30, Ann 40.
    let data = workbook.pivot_data("sheet-1", "p1").unwrap();
    let labels: Vec<_> = data.row_labels.iter().map(|l| l[1].clone()).collect();
    assert_eq!(
        labels,
        [Value::Text("Bob".into()), Value::Text("Ann".into())]
    );
    assert_eq!(data.grand_totals, [Some(70.0)]);

    let saved = file::to_json(&workbook);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&saved).unwrap(),
        serde_json::from_str::<serde_json::Value>(fixture).unwrap()
    );
    assert_eq!(file::from_json(&saved).unwrap(), workbook);
}

#[test]
fn a_file_reads_back_as_the_workbook_that_wrote_it() {
    let op = |value: serde_json::Value| -> Op { serde_json::from_value(value).unwrap() };
    let cell = |col: u32| serde_json::json!({ "startRow": 0, "startCol": col, "endRow": 0, "endCol": col });
    let mut workbook = Workbook::new();
    for value in [
        serde_json::json!({ "type": "setFormat", "sheet": "sheet-1", "range": cell(0), "format": { "bold": true } }),
        serde_json::json!({ "type": "setFormat", "sheet": "sheet-1", "range": cell(2), "format": { "bold": true } }),
        serde_json::json!({ "type": "setBorders", "sheet": "sheet-1", "range": cell(0), "borders": { "top": { "style": "solid", "color": "#112233" } } }),
        serde_json::json!({ "type": "setBorders", "sheet": "sheet-1", "range": cell(2), "borders": { "top": { "style": "solid", "color": "#112233" } } }),
        // Two rectangles side by side, as the operations left them: reading them one by one
        // would join them.
        serde_json::json!({ "type": "deleteColumns", "sheet": "sheet-1", "start": 1, "end": 1 }),
    ] {
        workbook.apply(op(value)).unwrap();
    }
    let json = file::to_json(&workbook);
    assert_eq!(file::to_json(&file::from_json(&json).unwrap()), json);
}

#[test]
fn native_version_one_keeps_optional_excel_settings_and_reads_older_grids() {
    let old = include_str!("fixtures/grid.json");
    let mut workbook = file::from_json(old).unwrap();
    let before = file::to_json(&workbook);
    let sheet = workbook.sheets()[0].id.clone();
    workbook
        .apply(Op::SetWorksheetView {
            sheet: sheet.clone(),
            view: usual_sheets::WorksheetView {
                zoom: 145,
                gridlines: false,
            },
        })
        .unwrap();
    let upgraded = file::to_json(&workbook);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&upgraded).unwrap()["version"],
        VERSION
    );
    let mut again = file::from_json(&upgraded).unwrap();
    assert_eq!(file::to_json(&again), upgraded);
    again
        .apply(Op::SetWorksheetView {
            sheet,
            view: usual_sheets::WorksheetView::default(),
        })
        .unwrap();
    assert_eq!(file::to_json(&again), before);
}

#[test]
fn inputs_read_the_same_in_any_order_with_repeats_and_blanks() {
    let mut workbook = Workbook::new();
    let sheet = workbook.sheets()[0].id.clone();
    let mut file: serde_json::Value = serde_json::from_str(&file::to_json(&workbook)).unwrap();
    let cell = |row: u32, col: u32, input: &str| serde_json::json!({"row": row, "col": col, "input": input});
    let read = |file: &serde_json::Value| file::from_json(&file.to_string());
    // In order, each once: as a file is written.
    file["sheets"][0]["cells"] =
        serde_json::json!([cell(0, 0, "a"), cell(0, 2, "=A1"), cell(3, 1, "2")]);
    for (row, col, input) in [(0, 0, "a"), (0, 2, "=A1"), (3, 1, "2")] {
        workbook
            .apply(Op::SetCell {
                sheet: sheet.clone(),
                row,
                col,
                input: input.into(),
            })
            .unwrap();
    }
    assert_eq!(read(&file).unwrap(), workbook);
    // Out of order, repeated and blank: each is set in turn, the last one winning.
    file["sheets"][0]["cells"] = serde_json::json!([
        cell(3, 1, "2"),
        cell(0, 2, "x"),
        cell(0, 0, "a"),
        cell(0, 2, "=A1"),
        cell(5, 5, "gone"),
        cell(5, 5, "  "),
    ]);
    assert_eq!(read(&file).unwrap(), workbook);
    // A cached result needs a formula, in order or not.
    file["sheets"][0]["cells"] = serde_json::json!([
        cell(0, 0, "a"),
        {"row": 0, "col": 1, "input": "1", "cached": {"type": "number", "value": 1}},
    ]);
    assert!(matches!(read(&file), Err(Error::InvalidFile(_))));
    file["sheets"][0]["cells"][1]["input"] = "=1".into();
    assert!(read(&file).is_ok());
}
