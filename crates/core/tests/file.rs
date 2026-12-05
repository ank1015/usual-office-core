//! The workbook's file: every version ever written opens.

use std::fs;
use std::path::Path;

use usual_core::file::{self, LATEST, PAGE_COMMENTS, PAGES, SITES, VALUE_FILTERS, VERSION};
use usual_core::{Error, Op, Value, Workbook};

/// A file as the current version writes it back: every sheet at Excel's size, whatever size the
/// file gave it.
fn at_excel_size(json: &str) -> serde_json::Value {
    let mut file: serde_json::Value = serde_json::from_str(json).unwrap();
    for sheet in file["sheets"].as_array_mut().unwrap() {
        sheet["layout"]["rowCount"] = usual_core::MAX_ROWS.into();
        sheet["layout"]["columnCount"] = usual_core::MAX_COLS.into();
    }
    file
}

/// Every fixture, by version. Each version the app has written has one: see `src/file.rs`.
fn fixtures() -> Vec<(u32, String)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let mut fixtures: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter_map(|path| {
            let stem = path.file_stem()?.to_str()?;
            let version = stem.strip_prefix('v')?.parse().ok()?;
            Some((version, fs::read_to_string(&path).unwrap()))
        })
        .collect();
    fixtures.sort();
    fixtures
}

#[test]
fn every_version_has_a_fixture() {
    let versions: Vec<u32> = fixtures().into_iter().map(|(v, _)| v).collect();
    assert_eq!(versions, (1..=LATEST).collect::<Vec<_>>());
}

#[test]
fn every_fixture_opens() {
    for (version, json) in fixtures() {
        let workbook = file::from_json(&json).unwrap_or_else(|e| panic!("v{version}: {e}"));
        assert!(!workbook.sheets().is_empty(), "v{version}");
    }
}

#[test]
fn the_first_fixture_opens_as_it_was_written() {
    let (_, json) = &fixtures()[0];
    let workbook = file::from_json(json).unwrap();
    let names: Vec<_> = workbook.sheets().into_iter().map(|s| s.name).collect();
    assert_eq!(names, ["Budget", "Notes"]);
    let cost = workbook.cell("sheet-1", 1, 1).unwrap().unwrap();
    assert_eq!(cost.value, Value::Number(1200.0));
    let paid = workbook.cell("sheet-1", 2, 1).unwrap().unwrap();
    assert_eq!(paid.value, Value::Bool(true));
    assert_eq!(workbook.cells("b2c3").unwrap().len(), 1);
}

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
        LATEST + 1
    );
    assert_eq!(
        file::from_json(&json),
        Err(Error::NewerFile {
            version: LATEST + 1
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
fn the_v2_fixture_keeps_sheet_state_and_the_new_outer_edges_after_shrink() {
    let json = include_str!("fixtures/v2.json");
    let workbook = file::from_json(json).unwrap();
    let sheets = workbook.sheets();
    assert_eq!(sheets[0].name, "Budget");
    assert!(sheets[0].hidden);
    assert_eq!(sheets[0].color.as_deref(), Some("#11a65d"));
    assert_eq!(sheets[1].name, "Notes");
    assert!(!sheets[1].hidden);
    let id = &sheets[0].id;
    let layout = workbook.layout(id).unwrap();
    // The file's 5 rows and 4 columns are read as Excel's size, which holds them.
    assert_eq!(
        (layout.row_count, layout.column_count),
        (usual_core::MAX_ROWS, usual_core::MAX_COLS)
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
    // Written at the current version, it is the version 2 file with what later versions add,
    // empty.
    let mut current: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(current["version"], VERSION);
    current["version"] = 2.into();
    for sheet in current["sheets"].as_array_mut().unwrap() {
        let sheet = sheet.as_object_mut().unwrap();
        for added in ["links", "comments", "tables", "charts"] {
            assert_eq!(sheet.remove(added), Some(serde_json::json!([])), "{added}");
        }
        assert_eq!(sheet.remove("filter"), Some(serde_json::Value::Null));
    }
    assert_eq!(current, at_excel_size(json));
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn the_v3_fixture_keeps_links_comments_the_filter_tables_and_charts() {
    let json = include_str!("fixtures/v3.json");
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
    // Written at the current version, it is the version 3 file: what version 4 adds to a
    // chart is left out when it is as version 3 had it.
    let mut current: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(current["version"], VERSION);
    current["version"] = 3.into();
    assert_eq!(current, at_excel_size(json));
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn the_v4_fixture_keeps_the_customized_look_of_its_charts() {
    use usual_core::{LabelPosition, PieLabel, PointShape, TrendlineKind};
    let json = include_str!("fixtures/v4.json");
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
    // Written at the current version, it is the version 4 file: version 5 adds only filter
    // conditions, which this file has none of.
    let mut current: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(current["version"], VERSION);
    current["version"] = 4.into();
    assert_eq!(current, at_excel_size(json));
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn the_v5_fixture_keeps_its_date_conditions_counted_from_today() {
    use usual_core::{Condition, RelativeDate};
    let json = include_str!("fixtures/v5.json");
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
    let mut upgraded: serde_json::Value = serde_json::from_str(&written).unwrap();
    assert_eq!(upgraded["version"], VERSION);
    upgraded["version"] = 5.into();
    assert_eq!(upgraded, at_excel_size(json));
    assert_eq!(file::from_json(&written).unwrap(), workbook);
}

#[test]
fn a_version_4_file_with_a_date_condition_counted_from_today_is_refused() {
    let mut file: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/v5.json")).unwrap();
    for version in [3, 4] {
        file["version"] = version.into();
        let refused = usual_core::file::from_json(&file.to_string());
        assert!(
            matches!(refused, Err(usual_core::Error::InvalidFile(_))),
            "version {version}: {refused:?}"
        );
    }
}

#[test]
fn v4_refuses_a_look_that_operations_could_not_make() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/v4.json")).unwrap();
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
    // A version 3 file holds none of these.
    let mut v3 = fixture.clone();
    v3["version"] = 3.into();
    assert!(matches!(
        file::from_json(&v3.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn v3_refuses_objects_that_operations_could_not_make() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/v3.json")).unwrap();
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
        ("charts/0/spec/kind", serde_json::json!("radar")),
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
    // A version 2 file holds none of these.
    let mut v2 = fixture.clone();
    v2["version"] = 2.into();
    assert!(matches!(
        file::from_json(&v2.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn v2_refuses_impossible_workbook_states() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/v2.json")).unwrap();
    for (path, bad) in [
        ("/sheets/1/hidden", serde_json::json!(true)),
        ("/sheets/0/layout/frozenColumns", serde_json::json!(5)),
        ("/sheets/0/cells/0/row", serde_json::json!(5)),
        (
            "/sheets/0/cells/0",
            serde_json::json!({"row": 1, "col": 3, "input": "covered"}),
        ),
        ("/sheets/0/horizontal/0/range/endRow", serde_json::json!(6)),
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
fn the_v6_fixture_keeps_home_formats_notes_rules_table_style_and_filter_sort() {
    let fixture = include_str!("fixtures/v6.json");
    let workbook = file::from_json(fixture).unwrap();
    let sheet = &workbook.sheets()[0].id;
    assert_eq!(workbook.notes(sheet).unwrap()[0].text, "Carry over");
    let formatting = workbook.format(sheet, 0, 0).unwrap();
    assert_eq!(formatting.indent, Some(2));
    assert_eq!(formatting.double_underline, Some(true));
    assert_eq!(formatting.baseline, Some(usual_core::Baseline::Superscript));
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

    let mut file: serde_json::Value = serde_json::from_str(fixture).unwrap();
    file["version"] = 5.into();
    assert!(matches!(
        file::from_json(&file.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn the_v7_fixture_preserves_the_insert_objects_and_rejects_the_previous_version_header() {
    let fixture = include_str!("fixtures/v7.json");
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
        usual_core::ChartKind::Histogram
    );
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );

    let mut old: serde_json::Value = serde_json::from_str(fixture).unwrap();
    old["version"] = 6.into();
    assert!(matches!(
        file::from_json(&old.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn the_v8_fixture_preserves_layout_names_and_calculation_mode() {
    use usual_core::{CalculationMode, PaperSize, PrintColor};

    let fixture = include_str!("fixtures/v8.json");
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

    let mut old: serde_json::Value = serde_json::from_str(fixture).unwrap();
    old["version"] = serde_json::json!(7);
    assert!(matches!(
        file::from_json(&old.to_string()),
        Err(Error::InvalidFile(_))
    ));
    let previous = file::from_json(include_str!("fixtures/v7.json")).unwrap();
    assert_eq!(
        previous.page_layout(&previous.sheets()[0].id).unwrap(),
        &usual_core::PageLayout::default()
    );
    assert_eq!(previous.calculation_mode(), CalculationMode::Automatic);
}

#[test]
fn the_v9_fixture_keeps_validation_and_outline_visibility_separate() {
    use usual_core::CellRef;

    let fixture = include_str!("fixtures/v9.json");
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
    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(8);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn the_v10_fixture_keeps_excel_rules_scoped_names_and_page_fitting() {
    use usual_core::{
        CellRef, ConditionalEffect, DrawingContent, PageMargins, PageScale, ValidationAlertStyle,
        ValidationCriteria,
    };

    let fixture = include_str!("fixtures/v10.json");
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
    let DrawingContent::Picture { bytes, .. } = &workbook.drawings("sheet-1").unwrap()[0].content
    else {
        panic!("a picture");
    };
    assert!(bytes.starts_with(b"\x89PNG"));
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

    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(9);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn the_v11_fixture_keeps_relative_names_and_names_with_a_backslash() {
    let workbook = file::from_json(include_str!("fixtures/v11.json")).unwrap();
    let value = |row, col| workbook.cell("sheet-1", row, col).unwrap().unwrap().value;
    // Prior, defined at B2 as =A2, is the cell to the left of the one using it.
    assert_eq!(value(1, 1), Value::Number(10.0));
    assert_eq!(value(2, 1), Value::Number(12.0));
    assert_eq!(value(0, 2), Value::Number(0.2));
    let names = workbook.defined_names();
    assert_eq!(names[0].name, r"\Tax");
    assert_eq!(
        names[1].anchor,
        Some(usual_core::CellRef { row: 1, col: 1 })
    );
    let saved = file::to_json(&workbook);
    assert_eq!(file::from_json(&saved).unwrap(), workbook);
}

#[test]
fn a_picture_written_as_a_list_of_bytes_still_opens_and_is_written_as_base64() {
    let mut old: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/v7.json")).unwrap();
    let png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2];
    old["sheets"][0]["insert"]["drawings"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({
            "id": "photo",
            "placement": { "type": "inCell", "cell": { "row": 9, "col": 0 } },
            "content": { "type": "picture", "format": "png", "bytes": png },
        }));
    let workbook = file::from_json(&old.to_string()).unwrap();
    let sheet = &workbook.sheets()[0].id;
    let drawing = &workbook.drawings(sheet).unwrap()[1];
    assert!(matches!(
        &drawing.content,
        usual_core::DrawingContent::Picture { bytes, .. } if bytes[..] == png
    ));
    assert!(file::to_json(&workbook).contains("\"bytes\":\"iVBORw0KGgoAAQI=\""));
}

#[test]
fn the_v12_fixture_keeps_print_titles_headers_footers_and_page_order() {
    use usual_core::{LineSpan, PageOrder};

    let fixture = include_str!("fixtures/v12.json");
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

    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(11);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
    // Without a layout of its own, a sheet of an earlier file prints as Excel's do.
    let previous = file::from_json(include_str!("fixtures/v10.json")).unwrap();
    assert!(!previous.page_layout("sheet-2").unwrap().setup.gridlines);
}

#[test]
fn the_v13_fixture_keeps_turned_drawings_and_the_pivot_s_shown_values_and_order() {
    let fixture = include_str!("fixtures/v13.json");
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

    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(12);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn the_v14_fixture_keeps_runs_of_rows_and_columns_on_a_sheet_of_excel_s_size() {
    let fixture = include_str!("fixtures/v14.json");
    let workbook = file::from_json(fixture).unwrap();
    let layout = workbook.layout("sheet-1").unwrap();
    assert_eq!(
        (layout.row_count, layout.column_count),
        (usual_core::MAX_ROWS, usual_core::MAX_COLS)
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
    // A version 14 file holds no components; saved, it is the same file at the current version.
    assert!(workbook.components("sheet-1").unwrap().is_empty());
    let saved = file::to_json(&workbook);
    let mut current = serde_json::from_str::<serde_json::Value>(&saved).unwrap();
    assert_eq!(current["version"], VERSION);
    current["version"] = 14.into();
    assert_eq!(
        current,
        serde_json::from_str::<serde_json::Value>(fixture).unwrap()
    );

    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(13);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn the_v15_fixture_keeps_components_and_fallback_on_a_sheet_of_excel_s_size() {
    use usual_core::{ComponentPlacement, ImageFormat, Range};

    let fixture = include_str!("fixtures/v15.json");
    let workbook = file::from_json(fixture).unwrap();
    let components = workbook.components("sheet-1").unwrap();
    assert_eq!(components.len(), 1);
    let component = &components[0];
    assert_eq!(component.id, "kpi-1");
    assert_eq!(component.title, "Revenue KPI");
    assert_eq!(
        component.placement,
        ComponentPlacement::InRange {
            range: Range {
                start_row: 0,
                start_col: 3,
                end_row: 5,
                end_col: 6,
            }
        }
    );
    let fallback = component.fallback.as_ref().unwrap();
    assert_eq!(fallback.alt_text, "Revenue KPI summary card");
    let image = fallback.image.as_ref().unwrap();
    assert_eq!(image.format, ImageFormat::Png);
    assert!(!image.bytes.is_empty());

    let layout = workbook.layout("sheet-1").unwrap();
    assert_eq!(
        (layout.row_count, layout.column_count),
        (usual_core::MAX_ROWS, usual_core::MAX_COLS)
    );
    assert_eq!((layout.rows[0].row, layout.rows[0].end), (0, Some(5)));

    // Saved as it was, but for its bindings (decision 0026).
    let saved = file::to_json(&workbook);
    let mut expected: serde_json::Value = serde_json::from_str(fixture).unwrap();
    expected["sheets"][0]["insert"]["components"][0]
        .as_object_mut()
        .unwrap()
        .remove("bindings");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&saved).unwrap(),
        expected
    );
    assert_eq!(file::from_json(&saved).unwrap(), workbook);

    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(14);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn the_v16_fixture_keeps_the_pivot_s_value_filters() {
    use usual_core::{PivotTopBy, PivotValueCondition, Value};

    let fixture = include_str!("fixtures/v16.json");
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

    // A version 15 file cannot hold them.
    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(15);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
}

#[test]
fn a_workbook_is_written_at_version_16_only_while_a_pivot_has_value_filters() {
    let mut workbook = file::from_json(include_str!("fixtures/v16.json")).unwrap();
    let version = |workbook: &Workbook| {
        serde_json::from_str::<serde_json::Value>(&file::to_json(workbook)).unwrap()["version"]
            .as_u64()
            .unwrap()
    };
    assert_eq!(version(&workbook), u64::from(VALUE_FILTERS));
    let mut pivot = workbook.pivot_tables("sheet-1").unwrap()[0].clone();
    pivot.value_filters.clear();
    workbook
        .apply(Op::SetPivotTable {
            sheet: "sheet-1".into(),
            pivot,
        })
        .unwrap();
    // Without them, an app of version 15 opens it.
    assert_eq!(version(&workbook), u64::from(VERSION));
}

#[test]
fn a_version_13_file_opens_and_is_saved_at_the_current_version_at_excel_s_size() {
    let fixture = include_str!("fixtures/v13.json");
    let workbook = file::from_json(fixture).unwrap();
    let layout = workbook.layout("sheet-1").unwrap();
    assert_eq!(
        (layout.row_count, layout.column_count),
        (usual_core::MAX_ROWS, usual_core::MAX_COLS)
    );
    let saved = file::to_json(&workbook);
    let mut current: serde_json::Value = serde_json::from_str(&saved).unwrap();
    assert_eq!(current["version"], VERSION);
    // The same file, at Excel's size: later versions add nothing else to what 13 wrote.
    current["version"] = 13.into();
    let mut expected = at_excel_size(fixture);
    // A turn is a float, written as 45.0 where the fixture has 45.
    expected["sheets"][0]["insert"]["drawings"][0]["rotation"] = 45.0.into();
    assert_eq!(current, expected);
    let reopened = file::from_json(&saved).unwrap();
    assert_eq!(reopened, workbook);
    assert_eq!(
        reopened.pivot_data("sheet-1", "p1").unwrap(),
        workbook.pivot_data("sheet-1", "p1").unwrap()
    );
}

/// A workbook read from its file is the workbook that wrote it, its formats', borders' and
/// rules' rectangles too: devices given the server's file then undo by the same rectangles as
/// the server (a restore names them).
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
fn the_v17_fixture_keeps_its_pages_colour_and_hidden_page() {
    use usual_core::SheetKind;

    let fixture = include_str!("fixtures/v17.json");
    let workbook = file::from_json(fixture).unwrap();
    let tabs = workbook.sheets();
    let kinds: Vec<_> = tabs
        .iter()
        .map(|t| (t.name.as_str(), t.kind, t.hidden))
        .collect();
    assert_eq!(
        kinds,
        [
            ("Sheet1", SheetKind::Sheet, false),
            ("Report", SheetKind::Html, false),
            ("Draft", SheetKind::Html, true)
        ]
    );
    assert_eq!(tabs[1].color.as_deref(), Some("#c8571b"));
    let page = workbook.page("page-1").unwrap();
    assert!(page.html.contains("data-bind=\"revenue\""));
    assert_eq!(workbook.page("page-2").unwrap().html, "");

    // Saved as it was, but for the IDs its elements are given as it is opened (decision 0022)
    // and the bindings it no longer has (decision 0026).
    let saved = file::to_json(&workbook);
    let mut expected: serde_json::Value = serde_json::from_str(fixture).unwrap();
    expected["sheets"][1]["page"]
        .as_object_mut()
        .unwrap()
        .remove("bindings");
    expected["sheets"][1]["page"]["html"] = serde_json::json!(
        "<!doctype html>\n<style>h1 { font: 600 24px Inter, sans-serif; }</style>\n<h1 data-uid=\"u1\">Revenue <span data-uid=\"u2\" data-bind=\"revenue\"></span></h1>\n<script>usual.binding('figures').then((r) => console.log(r.values));</script>\n"
    );
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&saved).unwrap(),
        expected
    );
    assert_eq!(file::from_json(&saved).unwrap(), workbook);

    // A version 16 file cannot hold a page.
    let mut prior: serde_json::Value = serde_json::from_str(fixture).unwrap();
    prior["version"] = serde_json::json!(16);
    assert!(matches!(
        file::from_json(&prior.to_string()),
        Err(Error::InvalidFile(_))
    ));
    // Nor a page cells, nor a sheet a page's content.
    let mut celled: serde_json::Value = serde_json::from_str(fixture).unwrap();
    celled["sheets"][1]["cells"] = serde_json::json!([{ "row": 0, "col": 0, "input": "x" }]);
    assert!(file::from_json(&celled.to_string()).is_err());
    let mut paged: serde_json::Value = serde_json::from_str(fixture).unwrap();
    paged["sheets"][0]["page"] = serde_json::json!({ "html": "" });
    assert!(file::from_json(&paged.to_string()).is_err());
}

#[test]
fn the_bindings_of_pages_and_components_of_every_version_are_dropped_as_it_opens() {
    // Decision 0026: the file opens as it was, but for its bindings, which are not written again.
    for fixture in [
        include_str!("fixtures/v15.json"),
        include_str!("fixtures/v17.json"),
        include_str!("fixtures/v18.json"),
        include_str!("fixtures/v19.json"),
    ] {
        assert!(fixture.contains("\"bindings\""));
        let workbook = file::from_json(fixture).unwrap();
        let written = file::to_json(&workbook);
        assert!(!written.contains("\"bindings\""), "{written}");
        assert_eq!(file::from_json(&written).unwrap(), workbook);
    }
}

#[test]
fn a_workbook_is_written_at_version_17_only_while_it_has_a_page() {
    let mut workbook = file::from_json(include_str!("fixtures/v17.json")).unwrap();
    let version = |workbook: &Workbook| {
        serde_json::from_str::<serde_json::Value>(&file::to_json(workbook)).unwrap()["version"]
            .as_u64()
            .unwrap()
    };
    assert_eq!(version(&workbook), u64::from(PAGES));
    for page in ["page-1", "page-2"] {
        workbook
            .apply(Op::RemoveSheet { sheet: page.into() })
            .unwrap();
    }
    assert_eq!(version(&workbook), u64::from(VERSION));
}

#[test]
fn the_v18_fixture_keeps_the_sites_its_pages_may_reach() {
    let fixture = include_str!("fixtures/v18.json");
    let workbook = file::from_json(fixture).unwrap();
    assert_eq!(
        workbook.allowed_domains(),
        ["cdn.jsdelivr.net", "*.example.com"]
    );
    let written: serde_json::Value = serde_json::from_str(&file::to_json(&workbook)).unwrap();
    assert_eq!(written["version"], SITES);
    assert_eq!(
        written["allowedDomains"],
        serde_json::json!(["cdn.jsdelivr.net", "*.example.com"])
    );

    // An earlier version could not hold them; nor can a file hold one an operation would refuse.
    let mut earlier: serde_json::Value = serde_json::from_str(fixture).unwrap();
    earlier["version"] = serde_json::json!(17);
    assert!(file::from_json(&earlier.to_string()).is_err());
    let mut local: serde_json::Value = serde_json::from_str(fixture).unwrap();
    local["allowedDomains"] = serde_json::json!(["localhost"]);
    assert!(file::from_json(&local.to_string()).is_err());
}

#[test]
fn a_workbook_is_written_at_version_18_only_while_it_allows_a_site() {
    let mut workbook = file::from_json(include_str!("fixtures/v18.json")).unwrap();
    let written = |workbook: &Workbook| {
        serde_json::from_str::<serde_json::Value>(&file::to_json(workbook)).unwrap()
    };
    assert_eq!(written(&workbook)["version"], SITES);
    for domain in ["cdn.jsdelivr.net", "*.example.com"] {
        workbook
            .apply(Op::RemoveDomain {
                domain: domain.into(),
            })
            .unwrap();
    }
    assert_eq!(written(&workbook)["version"], PAGES);
    assert!(written(&workbook).get("allowedDomains").is_none());
}

#[test]
fn the_v19_fixture_keeps_comments_on_a_page_s_elements() {
    let fixture = include_str!("fixtures/v19.json");
    let workbook = file::from_json(fixture).unwrap();
    let threads = workbook.comments("page-1").unwrap();
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0].element.as_deref(), Some("u1"));
    assert_eq!(threads[0].messages.len(), 2);
    let written: serde_json::Value = serde_json::from_str(&file::to_json(&workbook)).unwrap();
    assert_eq!(written["version"], PAGE_COMMENTS);

    // An earlier version could not hold them, nor may a page's comment be on a cell.
    let mut earlier: serde_json::Value = serde_json::from_str(fixture).unwrap();
    earlier["version"] = serde_json::json!(18);
    assert!(file::from_json(&earlier.to_string()).is_err());
    let mut on_cell: serde_json::Value = serde_json::from_str(fixture).unwrap();
    on_cell["sheets"][1]["comments"][0]
        .as_object_mut()
        .unwrap()
        .remove("element");
    assert!(file::from_json(&on_cell.to_string()).is_err());
}

#[test]
fn a_workbook_is_written_at_version_19_only_while_a_page_has_a_comment() {
    let mut workbook = file::from_json(include_str!("fixtures/v19.json")).unwrap();
    let version = |workbook: &Workbook| {
        serde_json::from_str::<serde_json::Value>(&file::to_json(workbook)).unwrap()["version"]
            .as_u64()
            .unwrap()
    };
    assert_eq!(version(&workbook), u64::from(PAGE_COMMENTS));
    workbook
        .apply(Op::DeleteComment { id: "pc1".into() })
        .unwrap();
    assert_eq!(version(&workbook), u64::from(SITES));
}

fn upgraded_v21_fixture() -> serde_json::Value {
    let mut expected: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/v21.json")).unwrap();
    for tab in expected["sheets"].as_array_mut().unwrap() {
        if let Some(doc) = tab.get_mut("doc") {
            doc["page"]["headerDistance"] = serde_json::json!(36.0);
            doc["page"]["footerDistance"] = serde_json::json!(36.0);
        }
    }
    expected
}

#[test]
fn the_v20_fixture_keeps_its_documents() {
    use usual_core::{
        LETTER, NumberingFormat, ParagraphAlign, ParagraphList, SheetKind, TextScript,
    };

    let fixture = include_str!("fixtures/v20.json");
    let workbook = file::from_json(fixture).unwrap();
    let tabs = workbook.sheets();
    let kinds: Vec<_> = tabs
        .iter()
        .map(|t| (t.name.as_str(), t.kind, t.hidden))
        .collect();
    assert_eq!(
        kinds,
        [
            ("Sheet1", SheetKind::Sheet, false),
            ("Report", SheetKind::Doc, false),
            ("Draft", SheetKind::Doc, true)
        ]
    );
    assert_eq!(tabs[1].color.as_deref(), Some("#2f5496"));
    let doc = workbook.doc("doc-1").unwrap();
    assert_eq!(doc.page, LETTER);
    let ids: Vec<_> = doc.paragraphs().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]);
    let p3 = &doc.paragraphs().nth(2).unwrap();
    assert_eq!(p3.align, Some(ParagraphAlign::Justify));
    assert_eq!((p3.space_after, p3.line_spacing), (Some(12.0), Some(1.15)));
    assert_eq!(p3.runs[1].text, "12%");
    assert_eq!(p3.runs[1].marks.color.as_deref(), Some("#C00000"));
    assert_eq!(p3.runs[4].text, " shows. Naïve café 😀.");
    let p5 = &doc.paragraphs().nth(4).unwrap();
    assert_eq!(
        p5.list,
        Some(ParagraphList::Number {
            level: 1,
            format: Some(NumberingFormat::LowerParen)
        })
    );
    assert_eq!(p5.runs[0].marks.size, Some(14.5));
    assert_eq!(p5.runs[1].marks.script, Some(TextScript::Super));
    assert_eq!(
        doc.paragraphs().nth(5).unwrap().runs[0].marks.bold,
        Some(false)
    );
    assert_eq!(doc.paragraphs().nth(6).unwrap().indent_first, Some(-18.0));
    assert!(doc.paragraphs().nth(7).unwrap().runs.is_empty());
    // Labels are worked out as it is read, never written.
    let labels: Vec<_> = doc.paragraphs().map(|p| p.label.as_deref()).collect();
    assert_eq!(
        labels,
        [
            None,
            None,
            None,
            Some("1."),
            Some("a)"),
            Some("–"),
            None,
            None
        ]
    );
    assert!(!fixture.contains("\"label\""));
    assert_eq!(workbook.doc("doc-2").unwrap().blocks.len(), 1);

    let saved = file::to_json(&workbook);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&saved).unwrap(),
        upgraded_v21_fixture()
    );
    assert_eq!(file::from_json(&saved).unwrap(), workbook);

    let refused = |change: &dyn Fn(&mut serde_json::Value)| {
        let mut file: serde_json::Value = serde_json::from_str(fixture).unwrap();
        change(&mut file);
        let shown = file.to_string();
        assert!(
            matches!(file::from_json(&shown), Err(Error::InvalidFile(_))),
            "{shown}"
        );
    };
    // A version 19 file cannot hold a document.
    refused(&|file| file["version"] = serde_json::json!(19));
    // Nor a document cells, a page's content or comments; nor a sheet a document's content.
    refused(&|file| {
        file["sheets"][1]["cells"] = serde_json::json!([{ "row": 0, "col": 0, "input": "x" }]);
    });
    refused(&|file| file["sheets"][1]["page"] = serde_json::json!({ "html": "" }));
    refused(&|file| {
        file["sheets"][1]["comments"] = serde_json::json!([{ "id": "c1", "row": 0, "col": 0,
            "resolved": false, "messages": [{ "id": "c1", "author": "A", "text": "x", "at": 1 }] }]);
    });
    refused(&|file| file["sheets"][0]["doc"] = file["sheets"][1]["doc"].clone());
    refused(&|file| {
        file["sheets"][1].as_object_mut().unwrap().remove("doc");
    });
    // Nor what operations could not make: a paragraph ID twice, an unknown style, a line
    // break in a paragraph, no paragraph.
    refused(&|file| file["sheets"][1]["doc"]["paragraphs"][1]["id"] = serde_json::json!("p1"));
    refused(&|file| {
        file["sheets"][1]["doc"]["paragraphs"][1]["style"] = serde_json::json!("Heading 9");
    });
    refused(&|file| {
        file["sheets"][1]["doc"]["paragraphs"][1]["runs"][0]["text"] = serde_json::json!("a\nb");
    });
    refused(&|file| file["sheets"][1]["doc"]["paragraphs"] = serde_json::json!([]));
}

#[test]
fn a_document_opens_with_any_page_it_can_have() {
    use serde_json::json;
    use usual_core::{DocMargins, DocPage, LETTER};

    let fixture = include_str!("fixtures/v20.json");
    let with_page = |page: &serde_json::Value| {
        let mut file: serde_json::Value = serde_json::from_str(fixture).unwrap();
        file["sheets"][1]["doc"]["page"] = page.clone();
        file
    };

    // Any other page a document can have opens as it is, and is written again the same: A4
    // with narrow margins, as a later version's page setup may give.
    let a4 = DocPage {
        width: 595.3,
        height: 841.9,
        margins: DocMargins {
            top: 36.0,
            right: 0.0,
            bottom: 36.0,
            left: 36.0,
        },
        ..LETTER
    };
    let file = with_page(&serde_json::to_value(&a4).unwrap());
    let opened = file::from_json(&file.to_string()).unwrap();
    assert_eq!(opened.doc("doc-1").unwrap().page, a4);
    assert_eq!(opened.doc("doc-2").unwrap().page, LETTER);
    let written: serde_json::Value = serde_json::from_str(&file::to_json(&opened)).unwrap();
    assert_eq!(
        written["sheets"][1]["doc"]["page"],
        file["sheets"][1]["doc"]["page"]
    );

    // Not one that is not a page: no width or height, a margin below 0, margins that leave no
    // room, a page without margins, or a length that is not a number.
    for page in [
        json!({ "width": 0.0, "height": 792.0, "margins": LETTER.margins }),
        json!({ "width": 612.0, "height": -1.0, "margins": LETTER.margins }),
        json!({ "width": 612.0, "height": 792.0,
            "margins": { "top": -1.0, "right": 72.0, "bottom": 72.0, "left": 72.0 } }),
        json!({ "width": 612.0, "height": 792.0,
            "margins": { "top": 72.0, "right": 306.0, "bottom": 72.0, "left": 306.0 } }),
        json!({ "width": 612.0, "height": 792.0,
            "margins": { "top": 400.0, "right": 72.0, "bottom": 400.0, "left": 72.0 } }),
        json!({ "width": 612.0, "height": 792.0 }),
        json!({ "width": "612", "height": 792.0, "margins": LETTER.margins }),
    ] {
        let shown = with_page(&page).to_string();
        assert!(
            matches!(file::from_json(&shown), Err(Error::InvalidFile(_))),
            "{shown}"
        );
    }
}

#[test]
fn a_workbook_is_written_at_version_21_only_while_it_has_a_document() {
    let mut workbook = file::from_json(include_str!("fixtures/v20.json")).unwrap();
    let version = |workbook: &Workbook| {
        serde_json::from_str::<serde_json::Value>(&file::to_json(workbook)).unwrap()["version"]
            .as_u64()
            .unwrap()
    };
    assert_eq!(version(&workbook), 21);
    for doc in ["doc-1", "doc-2"] {
        workbook
            .apply(Op::RemoveSheet { sheet: doc.into() })
            .unwrap();
    }
    // Written as before: an app that knows no documents opens it.
    let written = file::to_json(&workbook);
    assert_eq!(version(&workbook), u64::from(VERSION));
    assert!(!written.contains("\"doc\""));
}

#[test]
fn every_earlier_version_opens_and_is_written_again_without_a_document() {
    for (version, json) in fixtures() {
        if version >= 20 {
            continue;
        }
        let workbook = file::from_json(&json).unwrap_or_else(|e| panic!("v{version}: {e}"));
        let written: serde_json::Value = serde_json::from_str(&file::to_json(&workbook)).unwrap();
        assert!(
            written["version"].as_u64().unwrap() < u64::from(LATEST),
            "v{version}"
        );
        assert_eq!(
            file::from_json(&file::to_json(&workbook)).unwrap(),
            workbook
        );
    }
}

#[test]
fn the_v20_paragraph_body_upgrades_to_v21_blocks() {
    let book = file::from_json(include_str!("fixtures/v20.json")).unwrap();
    let saved: serde_json::Value = serde_json::from_str(&file::to_json(&book)).unwrap();
    assert_eq!(saved["version"], 21);
    let doc = &saved["sheets"][1]["doc"];
    assert_eq!(doc["blocks"][0]["kind"], "paragraph");
    assert_eq!(doc["blocks"][0]["id"], "p1");
    assert!(doc.get("paragraphs").is_none());
    assert_eq!(file::from_json(&saved.to_string()).unwrap(), book);
}

#[test]
fn v20_literal_replacement_characters_and_small_pages_survive_edit_and_undo() {
    let mut file: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/v20.json")).unwrap();
    let doc = &mut file["sheets"][1]["doc"];
    doc["paragraphs"][0]["runs"][0]["text"] = serde_json::json!("old\u{fffc}text");
    doc["page"] = serde_json::json!({"width":60,"height":80,"margins":{"left":0,"right":0,"top":0,"bottom":0}});
    let mut book = file::from_json(&file.to_string()).unwrap();
    for value in [
        serde_json::json!({"type":"deleteText","sheet":"doc-1","paragraph":"p1","from":3,"to":4}),
        serde_json::json!({"type":"setDocPage","sheet":"doc-1","width":100}),
    ] {
        let before = file::to_json(&book);
        let undo = book
            .apply_with_reverse(serde_json::from_value(value).unwrap())
            .unwrap();
        for edit in undo.reverse {
            book.apply(edit).unwrap();
        }
        assert_eq!(file::to_json(&book), before);
        assert_eq!(file::from_json(&before).unwrap(), book);
    }
}
