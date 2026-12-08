use usual_sheets::{
    AxisOptions, ChartAnchor, ChartAppearance, ChartAxisAppearance, ChartKind, ChartSeries,
    ChartSpec, ChartTextStyle, ChartTickPosition, ChartTitlePosition, Condition, DataLabels,
    DataRange, FilterCriteria, Gridlines, LabelPosition, LegendPosition, NumberFormat,
    NumberFormatKind, Op, PieLabel, PointShape, Range, SeriesKind, Stacking, Trendline,
    TrendlineKind, Workbook,
};

use super::{SHEET, apply, filled, range, refused, round_trips};

fn data(sheet: &str, range: Range) -> DataRange {
    DataRange {
        sheet: sheet.into(),
        range,
    }
}

fn series(range: Range) -> ChartSeries {
    ChartSeries {
        range: data(SHEET, range),
        name: None,
        outline: None,
        color: None,
        kind: None,
        right_axis: false,
        line_width: None,
        point_size: None,
        point_shape: None,
        data_labels: None,
        trendline: None,
    }
}

fn spec(kind: ChartKind) -> ChartSpec {
    ChartSpec {
        kind,
        stacking: Stacking::None,
        title: Some("Sales".into()),
        subtitle: None,
        x_axis_title: Some("Month".into()),
        y_axis_title: None,
        legend: LegendPosition::Bottom,
        labels: Some(data(SHEET, range(0, 0, 3, 0))),
        series: vec![series(range(0, 1, 3, 1)), series(range(0, 2, 3, 2))],
        header: true,
        include_hidden: false,
        background: None,
        font: None,
        border: None,
        horizontal_axis: AxisOptions::default(),
        vertical_axis: AxisOptions::default(),
        right_vertical_axis: AxisOptions::default(),
        pie_label: PieLabel::Percent,
        hole: None,
        insert_options: None,
        appearance: None,
    }
}

/// A chart with every option of Sheets' Customize tab set.
fn customized() -> ChartSpec {
    let mut spec = spec(ChartKind::Line);
    spec.appearance = Some(Box::new(ChartAppearance {
        alt_text: Some("Sales by month".into()),
        title_position: Some(ChartTitlePosition::Overlay),
        title_text: Some(ChartTextStyle {
            size: Some(24),
            bold: true,
            italic: true,
            color: Some("#3344EE".into()),
        }),
        data_table: true,
        gap_width: Some(180),
        ..ChartAppearance::default()
    }));
    spec.series[0].name = Some("Revenue".into());
    spec.series[0].outline = Some("#2255FF".into());
    spec.font = Some("Georgia".into());
    spec.border = Some("#CCCCCC".into());
    spec.horizontal_axis = AxisOptions {
        reverse: true,
        appearance: Some(Box::new(ChartAxisAppearance {
            major_ticks: Some(ChartTickPosition::Cross),
            crosses_at: Some(2.0),
            ..ChartAxisAppearance::default()
        })),
        hide_labels: true,
        gridlines: Gridlines {
            major: Some(true),
            major_ticks: true,
            ..Gridlines::default()
        },
        ..AxisOptions::default()
    };
    spec.vertical_axis = AxisOptions {
        min: Some(1.0),
        appearance: Some(Box::new(ChartAxisAppearance {
            major_unit: Some(20.0),
            minor_unit: Some(5.0),
            ..ChartAxisAppearance::default()
        })),
        max: Some(1000.0),
        log_scale: true,
        format: Some(NumberFormat {
            kind: NumberFormatKind::Percent,
            pattern: None,
        }),
        gridlines: Gridlines {
            major_color: Some("#E0E0E0".into()),
            minor: true,
            minor_color: Some("#f0f0f0".into()),
            minor_count: Some(4),
            minor_ticks: true,
            ..Gridlines::default()
        },
        ..AxisOptions::default()
    };
    spec.right_vertical_axis.max = Some(50.0);
    spec.pie_label = PieLabel::Value;
    spec.hole = Some(25);
    spec.series[0].line_width = Some(4);
    spec.series[0].point_size = Some(10);
    spec.series[0].point_shape = Some(PointShape::Diamond);
    spec.series[0].data_labels = Some(DataLabels {
        position: LabelPosition::Above,
        format: None,
        color: Some("#202124".into()),
        text: None,
    });
    spec.series[1].trendline = Some(Trendline {
        kind: TrendlineKind::Polynomial,
        degree: Some(3),
        period: None,
        color: Some("#FF0000".into()),
        width: Some(1),
    });
    spec
}

fn anchor(row: u32, col: u32) -> ChartAnchor {
    ChartAnchor {
        row,
        col,
        dx: 4,
        dy: 8,
    }
}

fn add(id: &str, spec: ChartSpec) -> Op {
    Op::AddChart {
        sheet: SHEET.into(),
        id: id.into(),
        spec,
        anchor: anchor(1, 4),
        width: 600,
        height: 371,
    }
}

fn sales() -> Workbook {
    let mut workbook = filled(&[
        &["Month", "North", "South"],
        &["Jan", "10", "7"],
        &["Feb", "", "8"],
        &["Mar", "30", "n/a"],
    ]);
    apply(&mut workbook, add("c1", spec(ChartKind::Column)));
    workbook
}

#[test]
fn a_chart_floats_on_its_sheet_and_is_updated_moved_and_removed() {
    let mut workbook = sales();
    let chart = &workbook.charts(SHEET).unwrap()[0];
    assert_eq!(chart.id, "c1");
    assert_eq!(chart.spec, spec(ChartKind::Column));
    assert_eq!(chart.anchor, anchor(1, 4));
    assert_eq!((chart.width, chart.height), (600, 371));
    let mut stacked = spec(ChartKind::Bar);
    stacked.stacking = Stacking::Percent;
    stacked.series[0].color = Some("#AA0000".into());
    stacked.background = Some("#FAFAFA".into());
    apply(
        &mut workbook,
        Op::UpdateChart {
            chart: "c1".into(),
            spec: stacked,
        },
    );
    apply(
        &mut workbook,
        Op::MoveChart {
            chart: "c1".into(),
            anchor: anchor(10, 0),
            width: 300,
            height: 200,
        },
    );
    let chart = &workbook.charts(SHEET).unwrap()[0];
    assert_eq!(chart.spec.kind, ChartKind::Bar);
    assert_eq!(chart.spec.stacking, Stacking::Percent);
    assert_eq!(chart.spec.series[0].color.as_deref(), Some("#aa0000"));
    assert_eq!(chart.spec.background.as_deref(), Some("#fafafa"));
    assert_eq!(chart.anchor, anchor(10, 0));
    assert_eq!((chart.width, chart.height), (300, 200));
    apply(&mut workbook, add("c2", spec(ChartKind::Pie)));
    let ids: Vec<_> = workbook
        .charts(SHEET)
        .unwrap()
        .into_iter()
        .map(|c| c.id)
        .collect();
    assert_eq!(ids, ["c1", "c2"], "bottom to top");
    apply(&mut workbook, Op::RemoveChart { chart: "c1".into() });
    assert_eq!(workbook.charts(SHEET).unwrap().len(), 1);
}

#[test]
fn a_charts_data_is_read_from_its_ranges_with_headers_as_names() {
    let workbook = sales();
    let data = workbook.chart_data(SHEET, "c1").unwrap();
    assert_eq!(data.labels, ["Jan", "Feb", "Mar"]);
    assert_eq!(data.x, [None, None, None]);
    assert_eq!(data.series.len(), 2);
    assert_eq!(data.series[0].name.as_deref(), Some("North"));
    assert_eq!(data.series[0].values, [Some(10.0), None, Some(30.0)]);
    assert_eq!(data.series[1].name.as_deref(), Some("South"));
    assert_eq!(data.series[1].values, [Some(7.0), Some(8.0), None]);
    assert_eq!(data.series[0].kind, None);
}

#[test]
fn without_headers_or_labels_the_points_are_numbered() {
    let mut workbook = sales();
    let mut plain = spec(ChartKind::Line);
    plain.header = false;
    plain.labels = None;
    plain.series = vec![series(range(1, 1, 3, 1))];
    apply(
        &mut workbook,
        Op::UpdateChart {
            chart: "c1".into(),
            spec: plain,
        },
    );
    let data = workbook.chart_data(SHEET, "c1").unwrap();
    assert_eq!(data.labels, ["1", "2", "3"]);
    assert_eq!(data.x, [Some(1.0), Some(2.0), Some(3.0)]);
    assert_eq!(data.series[0].name, None);
    assert_eq!(data.series[0].values, [Some(10.0), None, Some(30.0)]);
}

#[test]
fn a_scatter_charts_labels_are_its_x_values_and_rows_can_be_series() {
    let mut workbook = filled(&[&["x", "1", "2", "4"], &["y", "1", "4", "16"]]);
    let mut scatter = spec(ChartKind::Scatter);
    scatter.labels = Some(data(SHEET, range(0, 0, 0, 3)));
    scatter.series = vec![series(range(1, 0, 1, 3))];
    apply(&mut workbook, add("s", scatter));
    let data = workbook.chart_data(SHEET, "s").unwrap();
    assert_eq!(data.x, [Some(1.0), Some(2.0), Some(4.0)]);
    assert_eq!(data.labels, ["1", "2", "4"]);
    assert_eq!(data.series[0].name.as_deref(), Some("y"));
    assert_eq!(data.series[0].values, [Some(1.0), Some(4.0), Some(16.0)]);
}

#[test]
fn a_combo_charts_series_are_columns_then_lines_unless_given() {
    let mut workbook = sales();
    let mut combo = spec(ChartKind::Combo);
    combo.series.push(ChartSeries {
        kind: Some(SeriesKind::Area),
        right_axis: true,
        ..series(range(0, 1, 3, 1))
    });
    apply(
        &mut workbook,
        Op::UpdateChart {
            chart: "c1".into(),
            spec: combo,
        },
    );
    let data = workbook.chart_data(SHEET, "c1").unwrap();
    let kinds: Vec<_> = data.series.iter().map(|s| s.kind).collect();
    assert_eq!(
        kinds,
        [
            Some(SeriesKind::Column),
            Some(SeriesKind::Line),
            Some(SeriesKind::Area)
        ]
    );
    assert!(data.series[2].right_axis);
}

#[test]
fn hidden_and_filtered_rows_are_left_out_unless_the_chart_plots_them() {
    let mut workbook = sales();
    apply(
        &mut workbook,
        Op::HideRows {
            sheet: SHEET.into(),
            start: 1,
            end: 1,
        },
    );
    apply(
        &mut workbook,
        Op::SetFilter {
            sheet: SHEET.into(),
            range: Some(range(0, 0, 3, 2)),
        },
    );
    apply(
        &mut workbook,
        Op::SetFilterCriteria {
            sheet: SHEET.into(),
            column: 2,
            criteria: Some(FilterCriteria {
                condition: Some(Condition::IsNotEmpty),
                hidden_values: vec!["n/a".into()],
                color: None,
            }),
        },
    );
    let data = workbook.chart_data(SHEET, "c1").unwrap();
    assert_eq!(data.labels, ["Feb"]);
    assert_eq!(data.series[1].values, [Some(8.0)]);
    let mut all = spec(ChartKind::Column);
    all.include_hidden = true;
    apply(
        &mut workbook,
        Op::UpdateChart {
            chart: "c1".into(),
            spec: all,
        },
    );
    assert_eq!(workbook.chart_data(SHEET, "c1").unwrap().labels.len(), 3);
}

#[test]
fn a_chart_keeps_its_customized_look_and_comes_back_from_its_file() {
    let mut workbook = sales();
    apply(
        &mut workbook,
        Op::UpdateChart {
            chart: "c1".into(),
            spec: customized(),
        },
    );
    let kept = &workbook.charts(SHEET).unwrap()[0].spec;
    // Colours are kept as #rrggbb in lower case, as everywhere.
    assert_eq!(kept.border.as_deref(), Some("#cccccc"));
    let appearance = kept.appearance.as_ref().unwrap();
    assert_eq!(
        appearance.title_text.as_ref().unwrap().color.as_deref(),
        Some("#3344ee")
    );
    assert_eq!(kept.series[0].outline.as_deref(), Some("#2255ff"));
    assert_eq!(
        workbook.chart_data(SHEET, "c1").unwrap().series[0]
            .name
            .as_deref(),
        Some("Revenue")
    );
    assert_eq!(
        kept.vertical_axis.gridlines.major_color.as_deref(),
        Some("#e0e0e0")
    );
    let trend = kept.series[1].trendline.as_ref().unwrap();
    assert_eq!(trend.color.as_deref(), Some("#ff0000"));
    assert_eq!(kept.series[0].point_shape, Some(PointShape::Diamond));
    round_trips(&workbook);
}

#[test]
fn a_customized_look_that_is_not_valid_is_refused() {
    let mut workbook = sales();
    let with = |change: fn(&mut ChartSpec)| {
        let mut spec = customized();
        change(&mut spec);
        Op::UpdateChart {
            chart: "c1".into(),
            spec,
        }
    };
    for (op, code) in vec![
        (with(|s| s.font = Some(" ".into())), "invalid_chart"),
        (with(|s| s.font = Some("f".repeat(101))), "invalid_chart"),
        (with(|s| s.border = Some("grey".into())), "invalid_format"),
        (
            with(|s| s.vertical_axis.min = Some(2000.0)),
            "invalid_chart",
        ),
        (with(|s| s.vertical_axis.min = Some(0.0)), "invalid_chart"),
        (
            with(|s| s.vertical_axis.max = Some(f64::INFINITY)),
            "invalid_chart",
        ),
        (
            with(|s| s.vertical_axis.gridlines.minor_count = Some(11)),
            "invalid_chart",
        ),
        (
            with(|s| {
                s.vertical_axis.format = Some(NumberFormat {
                    kind: NumberFormatKind::Custom,
                    pattern: None,
                });
            }),
            "invalid_chart",
        ),
        (
            with(|s| s.horizontal_axis.gridlines.major_color = Some("x".into())),
            "invalid_format",
        ),
        (with(|s| s.hole = Some(91)), "invalid_chart"),
        (
            with(|s| s.vertical_axis.appearance.as_mut().unwrap().major_unit = Some(0.0)),
            "invalid_chart",
        ),
        (
            with(|s| s.appearance.as_mut().unwrap().gap_width = Some(501)),
            "invalid_chart",
        ),
        (with(|s| s.series[0].line_width = Some(33)), "invalid_chart"),
        (with(|s| s.series[0].point_size = Some(65)), "invalid_chart"),
        (
            with(|s| {
                if let Some(labels) = &mut s.series[0].data_labels {
                    labels.color = Some("blue".into());
                }
            }),
            "invalid_format",
        ),
        (
            with(|s| {
                if let Some(trend) = &mut s.series[1].trendline {
                    trend.degree = Some(1);
                }
            }),
            "invalid_chart",
        ),
        (
            with(|s| {
                if let Some(trend) = &mut s.series[1].trendline {
                    trend.period = Some(11);
                }
            }),
            "invalid_chart",
        ),
        (
            with(|s| {
                if let Some(trend) = &mut s.series[1].trendline {
                    trend.width = Some(0);
                }
            }),
            "invalid_chart",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
}

#[test]
fn charts_that_are_not_valid_are_refused() {
    let mut workbook = sales();
    let mut square = spec(ChartKind::Column);
    square.series = vec![series(range(0, 1, 3, 2))];
    let mut elsewhere = spec(ChartKind::Column);
    elsewhere.labels = Some(data("nope", range(0, 0, 3, 0)));
    let mut colour = spec(ChartKind::Column);
    colour.series[0].color = Some("red".into());
    let mut long = spec(ChartKind::Column);
    long.title = Some("t".repeat(1001));
    let sized = |width, height, anchor| Op::AddChart {
        sheet: SHEET.into(),
        id: "c2".into(),
        spec: spec(ChartKind::Column),
        anchor,
        width,
        height,
    };
    for (op, code) in [
        (add("c1", spec(ChartKind::Line)), "duplicate_id"),
        (add("", spec(ChartKind::Line)), "invalid_id"),
        (add("c2", square), "invalid_chart"),
        (add("c2", elsewhere), "unknown_sheet"),
        (add("c2", colour), "invalid_format"),
        (add("c2", long), "invalid_chart"),
        (sized(0, 100, anchor(0, 0)), "invalid_chart"),
        (sized(100, 10_001, anchor(0, 0)), "invalid_chart"),
        (
            sized(100, 100, anchor(usual_sheets::MAX_ROWS, 0)),
            "out_of_bounds",
        ),
        (
            sized(
                100,
                100,
                ChartAnchor {
                    row: 0,
                    col: 0,
                    dx: 20_000,
                    dy: 0,
                },
            ),
            "invalid_chart",
        ),
        (
            Op::UpdateChart {
                chart: "nope".into(),
                spec: spec(ChartKind::Line),
            },
            "unknown_object",
        ),
        (
            Op::MoveChart {
                chart: "c1".into(),
                anchor: anchor(0, usual_sheets::MAX_COLS),
                width: 10,
                height: 10,
            },
            "out_of_bounds",
        ),
        (
            Op::RemoveChart {
                chart: "nope".into(),
            },
            "unknown_object",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
    assert_eq!(
        workbook.chart_data(SHEET, "nope").unwrap_err().code(),
        "unknown_object"
    );
}

#[test]
fn a_chart_moves_with_its_cell_and_its_data_with_the_cells_it_reads() {
    let mut workbook = sales();
    apply(
        &mut workbook,
        Op::InsertRows {
            sheet: SHEET.into(),
            at: 0,
            count: 2,
        },
    );
    apply(
        &mut workbook,
        Op::InsertColumns {
            sheet: SHEET.into(),
            at: 2,
            count: 1,
        },
    );
    let chart = &workbook.charts(SHEET).unwrap()[0];
    assert_eq!(chart.anchor, anchor(3, 5));
    assert_eq!(chart.spec.labels.as_ref().unwrap().range, range(2, 0, 5, 0));
    assert_eq!(chart.spec.series[0].range.range, range(2, 1, 5, 1));
    assert_eq!(chart.spec.series[1].range.range, range(2, 3, 5, 3));
    let data = workbook.chart_data(SHEET, "c1").unwrap();
    assert_eq!(data.series[1].values, [Some(7.0), Some(8.0), None]);
    // A row inserted inside a series grows it.
    apply(
        &mut workbook,
        Op::InsertRows {
            sheet: SHEET.into(),
            at: 4,
            count: 1,
        },
    );
    assert_eq!(workbook.chart_data(SHEET, "c1").unwrap().labels.len(), 4);
    // Its anchor's row deleted, it moves to the next row; a series' cells deleted, it goes.
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 3,
            end: 3,
        },
    );
    assert_eq!(workbook.charts(SHEET).unwrap()[0].anchor, anchor(3, 5));
    apply(
        &mut workbook,
        Op::DeleteColumns {
            sheet: SHEET.into(),
            start: 3,
            end: 3,
        },
    );
    let chart = &workbook.charts(SHEET).unwrap()[0];
    assert_eq!(chart.spec.series.len(), 1);
    assert_eq!(chart.anchor, anchor(3, 4));
    // Deleting every row after the first moves it to the first new row that comes in.
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 1,
            end: usual_sheets::MAX_ROWS - 1,
        },
    );
    let chart = &workbook.charts(SHEET).unwrap()[0];
    assert_eq!(chart.anchor.row, 1);
    assert_eq!(chart.spec.labels, None);
    assert!(chart.spec.series.is_empty());
}

#[test]
fn a_chart_draws_from_another_sheet_and_loses_that_data_when_it_goes() {
    let mut workbook = sales();
    apply(
        &mut workbook,
        Op::AddSheet {
            id: "data".into(),
            name: "Data".into(),
        },
    );
    apply(&mut workbook, super::set("data", 0, 0, "5"));
    apply(&mut workbook, super::set("data", 1, 0, "6"));
    let mut mixed = spec(ChartKind::Area);
    mixed.header = false;
    mixed.labels = None;
    mixed.series = vec![series(range(0, 0, 1, 0))];
    mixed.series[0].range = data("data", range(0, 0, 1, 0));
    apply(
        &mut workbook,
        Op::UpdateChart {
            chart: "c1".into(),
            spec: mixed,
        },
    );
    apply(
        &mut workbook,
        Op::InsertRows {
            sheet: "data".into(),
            at: 0,
            count: 1,
        },
    );
    let chart = &workbook.charts(SHEET).unwrap()[0];
    assert_eq!(chart.spec.series[0].range.range, range(1, 0, 2, 0));
    assert_eq!(
        workbook.chart_data(SHEET, "c1").unwrap().series[0].values,
        [Some(5.0), Some(6.0)]
    );
    round_trips(&workbook);
    apply(
        &mut workbook,
        Op::RemoveSheet {
            sheet: "data".into(),
        },
    );
    assert!(workbook.charts(SHEET).unwrap()[0].spec.series.is_empty());
}

#[test]
fn a_copied_sheets_charts_read_the_copy() {
    let mut workbook = sales();
    apply(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: SHEET.into(),
            id: "s2".into(),
        },
    );
    let copy = &workbook.charts("s2").unwrap()[0];
    assert_eq!(copy.id, "s2:c1");
    assert_eq!(copy.spec.series[0].range.sheet, "s2");
    apply(&mut workbook, super::set("s2", 1, 1, "99"));
    assert_eq!(
        workbook.chart_data("s2", "s2:c1").unwrap().series[0].values[0],
        Some(99.0)
    );
    assert_eq!(
        workbook.chart_data(SHEET, "c1").unwrap().series[0].values[0],
        Some(10.0)
    );
    round_trips(&workbook);
}

#[test]
fn a_spec_crosses_as_json_with_its_optional_parts_left_out() {
    let op: Op = serde_json::from_str(
        r#"{"type":"addChart","sheet":"sheet-1","id":"j","width":400,"height":300,
            "anchor":{"row":0,"col":0,"dx":0,"dy":0},
            "spec":{"kind":"doughnut","series":[{"range":{"sheet":"sheet-1","range":{"startRow":0,"startCol":1,"endRow":3,"endCol":1}}}]}}"#,
    )
    .unwrap();
    let mut workbook = sales();
    apply(&mut workbook, op);
    let chart = workbook.charts(SHEET).unwrap().pop().unwrap();
    assert_eq!(chart.spec.legend, LegendPosition::Auto);
    assert!(!chart.spec.header);
    let json = serde_json::to_value(&chart.spec).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "kind": "doughnut",
            "stacking": "none",
            "legend": "auto",
            "series": [{"range": {"sheet": "sheet-1", "range": {"startRow": 0, "startCol": 1, "endRow": 3, "endCol": 1}}, "rightAxis": false}],
            "header": false,
            "includeHidden": false
        })
    );
}

#[test]
fn scatter_categories_use_their_source_positions() {
    // SHEETS-INSERT-005
    let mut workbook = filled(&[
        &["Month", "Sales"],
        &["Jan", "12"],
        &["Feb", ""],
        &["Mar", "7"],
    ]);
    let mut scatter = spec(ChartKind::Scatter);
    scatter.series.truncate(1);
    apply(&mut workbook, add("scatter", scatter));
    let data = workbook.chart_data(SHEET, "scatter").unwrap();
    assert_eq!(data.x, [Some(1.0), Some(2.0), Some(3.0)]);
    assert_eq!(data.series[0].values, [Some(12.0), None, Some(7.0)]);
}

#[test]
fn histogram_bins_the_numeric_values_from_the_selected_series() {
    // SHEETS-INSERT-005
    let mut workbook = filled(&[
        &["Month", "Sales", "Returns"],
        &["Jan", "1", "4"],
        &["Feb", "2", "text"],
        &["Mar", "3", "5"],
    ]);
    let mut histogram = spec(ChartKind::Histogram);
    histogram.insert_options = Some(Box::new(usual_sheets::ChartOptions {
        bins: Some(2),
        ..Default::default()
    }));
    apply(&mut workbook, add("histogram", histogram));
    let usual_sheets::InsertChartData::Histogram { bins } =
        workbook.insert_chart_data(SHEET, "histogram").unwrap()
    else {
        panic!("expected histogram bins");
    };
    assert_eq!(bins.iter().map(|bin| bin.count).collect::<Vec<_>>(), [3, 2]);
    assert!((bins[0].start - 1.0).abs() < f64::EPSILON);
    assert!((bins[1].end - 5.0).abs() < f64::EPSILON);
}

#[test]
fn automatic_histogram_keeps_scott_bins_equal_width_past_the_largest_value() {
    let mut workbook = filled(&[
        &["Month", "Sales", "Costs"],
        &["Jan", "100", "130"],
        &["Feb", "110", "140"],
        &["Mar", "120", "150"],
    ]);
    apply(&mut workbook, add("histogram", spec(ChartKind::Histogram)));
    let usual_sheets::InsertChartData::Histogram { bins } =
        workbook.insert_chart_data(SHEET, "histogram").unwrap()
    else {
        panic!("expected histogram bins");
    };
    let width = 3.5 * 350_f64.sqrt() / 6_f64.cbrt();
    assert_eq!(bins.iter().map(|bin| bin.count).collect::<Vec<_>>(), [4, 2]);
    assert!((bins[0].end - (100.0 + width)).abs() < 1e-10);
    assert!((bins[1].end - (100.0 + width * 2.0)).abs() < 1e-10);
}

fn shape(id: &str, z: u32) -> usual_sheets::Drawing {
    serde_json::from_value(serde_json::json!({
        "id": id,
        "placement": {"type": "overCells", "anchor": {"row": 1, "col": 4, "dx": 20, "dy": 20},
            "width": 120, "height": 80},
        "content": {"type": "shape", "shape": "Rectangle"},
        "z": z,
    }))
    .unwrap()
}

/// A picture, its bytes added to the workbook first (CHANGE-ASSET-001).
fn picture(workbook: &mut Workbook, id: &str) -> usual_sheets::Drawing {
    let mut drawing = shape(id, 0);
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&[0; 8]);
    drawing.content = usual_sheets::DrawingContent::Picture {
        format: usual_sheets::ImageFormat::Png,
        asset: workbook
            .add_asset(&bytes, usual_sheets::ImageFormat::Png)
            .unwrap(),
        alt_text: String::new(),
    };
    drawing
}

fn ink(id: &str) -> usual_sheets::Drawing {
    let mut drawing = shape(id, 0);
    drawing.content = serde_json::from_value(serde_json::json!({"type": "ink", "tool": "pen",
        "color": "#000000", "width": 2, "points": [[0.1, 0.1], [0.9, 0.9]]}))
    .unwrap();
    drawing
}

fn stack(workbook: &Workbook) -> Vec<String> {
    workbook
        .object_order(SHEET)
        .unwrap()
        .into_iter()
        .map(|o| o.id)
        .collect()
}

fn reorder(kind: usual_sheets::ObjectKind, id: &str, to: u32) -> Op {
    Op::ReorderObject {
        sheet: SHEET.into(),
        object: usual_sheets::ObjectRef {
            kind,
            id: id.into(),
        },
        to,
    }
}

/// [SHEETS-OBJECTS-005] Charts and drawings share one stack: a new object goes on top, and
/// each of Bring Forward, Send Backward, Bring to Front and Send to Back moves a chart past a
/// shape and a shape past a chart, each undone as one change.
#[test]
fn charts_and_drawings_share_one_stacking_order() {
    use usual_sheets::ObjectKind::{Chart, Drawing};

    let mut workbook = sales();
    apply(
        &mut workbook,
        Op::SetDrawing {
            sheet: SHEET.into(),
            drawing: shape("s1", 0),
        },
    );
    // The shape drawn after the chart is over it.
    assert_eq!(stack(&workbook), ["c1", "s1"]);
    let moves = [
        (reorder(Chart, "c1", 1), ["s1", "c1"]), // Bring Forward (the chart)
        (reorder(Chart, "c1", 0), ["c1", "s1"]), // Send Backward
        (reorder(Drawing, "s1", 0), ["s1", "c1"]), // Send to Back (the shape)
        (reorder(Drawing, "s1", 1), ["c1", "s1"]), // Bring to Front
        (reorder(Drawing, "s1", 0), ["s1", "c1"]), // Send Backward
        (reorder(Chart, "c1", 0), ["c1", "s1"]), // Send to Back (the chart)
        (reorder(Chart, "c1", 1), ["s1", "c1"]), // Bring to Front
    ];
    for (op, order) in moves {
        let before = stack(&workbook);
        let file = usual_sheets::file::to_json(&workbook);
        let applied = workbook.apply_ops_with_reverse(vec![op]).unwrap();
        assert_eq!(stack(&workbook), order);
        let mut undone = workbook.clone();
        undone.apply_ops_with_reverse(applied.reverse).unwrap();
        assert_eq!(stack(&undone), before);
        assert_eq!(usual_sheets::file::to_json(&undone), file);
        round_trips(&workbook);
    }
    // A new chart goes on top of the shape.
    let mut next = workbook.clone();
    apply(&mut next, Op::RemoveChart { chart: "c1".into() });
    apply(&mut next, add("c2", spec(ChartKind::Column)));
    assert_eq!(stack(&next), ["s1", "c2"]);
    refused(&mut workbook, reorder(Chart, "c1", 2), "out_of_bounds");
    refused(&mut workbook, reorder(Chart, "none", 0), "unknown_object");
}

/// A picture and an ink stroke are reordered between each other, and their order is kept
/// when the file is read again.
#[test]
fn pictures_and_ink_reorder_and_reopen_in_their_order() {
    use usual_sheets::ObjectKind::Drawing;

    let mut workbook = sales();
    for drawing in [picture(&mut workbook, "p1"), ink("i1")] {
        apply(
            &mut workbook,
            Op::SetDrawing {
                sheet: SHEET.into(),
                drawing,
            },
        );
    }
    assert_eq!(stack(&workbook), ["c1", "p1", "i1"]);
    apply(&mut workbook, reorder(Drawing, "i1", 0));
    assert_eq!(stack(&workbook), ["i1", "c1", "p1"]);
    // `drawings` lists them bottom to top too.
    let drawings: Vec<_> = workbook
        .drawings(SHEET)
        .unwrap()
        .into_iter()
        .map(|d| d.id)
        .collect();
    assert_eq!(drawings, ["i1", "p1"]);
    // Changing a drawing keeps its place, whatever `z` it is sent with.
    let mut moved = picture(&mut workbook, "p1");
    moved.z = 0;
    apply(
        &mut workbook,
        Op::SetDrawing {
            sheet: SHEET.into(),
            drawing: moved,
        },
    );
    assert_eq!(stack(&workbook), ["i1", "c1", "p1"]);
    round_trips(&workbook);
    let reopened = usual_sheets::file::from_json(&usual_sheets::file::to_json(&workbook)).unwrap();
    assert_eq!(stack(&reopened), ["i1", "c1", "p1"]);
}

/// Takes every `z` out of a file, as one from before the shared stacking order.
fn strip_z(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Object(map) => {
            map.remove("z");
            map.values_mut().for_each(strip_z);
        }
        serde_json::Value::Array(items) => items.iter_mut().for_each(strip_z),
        _ => {}
    }
}

/// A workbook from before the shared order (no `z` anywhere) keeps how it was drawn: its
/// charts under its drawings.
#[test]
fn a_file_without_stacking_order_keeps_charts_under_drawings() {
    let mut workbook = sales();
    apply(
        &mut workbook,
        Op::SetDrawing {
            sheet: SHEET.into(),
            drawing: shape("s1", 0),
        },
    );
    apply(&mut workbook, add("c2", spec(ChartKind::Line)));
    let mut file: serde_json::Value =
        serde_json::from_str(&usual_sheets::file::to_json(&workbook)).unwrap();
    strip_z(&mut file);
    let old = usual_sheets::file::from_json(&file.to_string()).unwrap();
    assert_eq!(stack(&old), ["c1", "c2", "s1"]);
    round_trips(&old);
}

/// In an xlsx file the drawing part lists its anchors bottom first, so a picture over a chart
/// (or under it) comes back so.
#[test]
fn the_stacking_order_survives_an_xlsx_round_trip() {
    use usual_sheets::ObjectKind::{Chart, Drawing};
    use usual_sheets::xlsx;

    let mut workbook = sales();
    let drawing = picture(&mut workbook, "p1");
    apply(
        &mut workbook,
        Op::SetDrawing {
            sheet: SHEET.into(),
            drawing,
        },
    );
    apply(&mut workbook, add("c2", spec(ChartKind::Line)));
    apply(&mut workbook, reorder(Chart, "c2", 0));
    let kinds = |book: &Workbook| -> Vec<usual_sheets::ObjectKind> {
        let sheet = book.sheets()[0].id.clone();
        book.object_order(&sheet)
            .unwrap()
            .into_iter()
            .map(|o| o.kind)
            .collect()
    };
    assert_eq!(kinds(&workbook), [Chart, Chart, Drawing]);
    let (book, _) = xlsx::read(&xlsx::write(&workbook).unwrap().0).unwrap();
    assert_eq!(kinds(&book), [Chart, Chart, Drawing]);
    apply(&mut workbook, reorder(Drawing, "p1", 0));
    let (book, _) = xlsx::read(&xlsx::write(&workbook).unwrap().0).unwrap();
    assert_eq!(kinds(&book), [Drawing, Chart, Chart]);
    apply(&mut workbook, reorder(Chart, "c1", 0));
    apply(&mut workbook, reorder(Drawing, "p1", 1));
    let (book, _) = xlsx::read(&xlsx::write(&workbook).unwrap().0).unwrap();
    assert_eq!(kinds(&book), [Chart, Drawing, Chart]);
    // CHANGE-ASSET-002: export reads the picture's bytes from the workbook, and import adds
    // them to the one it reads, under the same asset.
    assert_eq!(book.asset_ids(), workbook.asset_ids());
    let id = workbook.asset_ids().pop_first().unwrap();
    assert_eq!(book.assets().get(&id), workbook.assets().get(&id));
    // A workbook without the bytes leaves the picture out, and says so.
    let bare = usual_sheets::file::from_json(&usual_sheets::file::to_json(&workbook)).unwrap();
    let (written, omitted) = xlsx::write(&bare).unwrap();
    assert!(omitted.iter().any(|o| o.contains("bytes")), "{omitted:?}");
    assert!(xlsx::read(&written).unwrap().0.asset_ids().is_empty());
}
