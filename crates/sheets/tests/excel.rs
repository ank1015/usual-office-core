//! Behaviour that follows Excel's: conditional formatting, defined names' scopes, data
//! validation, calculation modes and the other Home, Insert, Page Layout, Formulas and Data
//! commands.

mod common;

use common::{FIRST, NAME, book, n, set, set_on, t, value, value_on};
use usual_sheets::{
    CalculationMode, CellRef, Change, ColorStop, Condition, ConditionalEffect, ConditionalFormat,
    ConditionalRule, DataValidation, DatePeriod, DefinedName, Error, FormatPatch, IconSet, Op,
    Range, Threshold, ValidationAlert, ValidationAlertStyle, ValidationCriteria,
    ValidationOperator, Workbook, file,
};

fn range(a1: &str) -> Range {
    let (first, last) = a1.split_once(':').unwrap_or((a1, a1));
    let first = CellRef::from_a1(first).unwrap();
    let last = CellRef::from_a1(last).unwrap();
    Range {
        start_row: first.row,
        start_col: first.col,
        end_row: last.row,
        end_col: last.col,
    }
}

/// The clock at a serial day, in UTC.
fn clock_at(serial: f64) -> usual_sheets::Clock {
    usual_sheets::Clock {
        unix_ms: (serial - 25_569.0) * 86_400_000.0,
        utc_offset_minutes: 0.0,
    }
}

fn bold() -> FormatPatch {
    FormatPatch {
        bold: Change::Set(true),
        ..FormatPatch::default()
    }
}

fn fill(color: &str) -> FormatPatch {
    FormatPatch {
        fill_color: Change::Set(color.into()),
        ..FormatPatch::default()
    }
}

fn rule(id: &str, ranges: &str, effect: ConditionalEffect) -> ConditionalRule {
    ConditionalRule {
        id: id.into(),
        ranges: vec![range(ranges)],
        anchor: None,
        stop_if_true: false,
        border: None,
        effect,
    }
}

fn add_rule(workbook: &mut Workbook, rule: ConditionalRule) {
    workbook
        .apply(Op::SetConditionalRule {
            sheet: FIRST.into(),
            rule,
        })
        .unwrap();
}

fn formats(workbook: &Workbook, area: &str) -> Vec<ConditionalFormat> {
    workbook.conditional_formats(FIRST, range(area)).unwrap()
}

/// The A1 addresses the rules format, in order.
fn formatted(workbook: &Workbook, area: &str) -> Vec<String> {
    formats(workbook, area)
        .into_iter()
        .map(|f| {
            CellRef {
                row: f.row,
                col: f.col,
            }
            .to_a1()
        })
        .collect()
}

fn column(values: &[&str]) -> Workbook {
    let inputs: Vec<(String, &str)> = values
        .iter()
        .enumerate()
        .map(|(i, v)| (format!("A{}", i + 1), *v))
        .collect();
    let inputs: Vec<(&str, &str)> = inputs.iter().map(|(a, v)| (a.as_str(), *v)).collect();
    book(&inputs)
}

#[test]
fn a_formula_entered_in_manual_mode_is_worked_out_but_not_what_depends_on_it() {
    let mut workbook = book(&[("A1", "5"), ("B1", "=A1*2")]);
    workbook
        .apply(Op::SetCalculationMode {
            mode: CalculationMode::Manual,
        })
        .unwrap();
    set(&mut workbook, "C1", "=1+1");
    assert_eq!(value(&workbook, "C1"), n(2.0));
    set(&mut workbook, "C1", "=A1+1");
    assert_eq!(value(&workbook, "C1"), n(6.0));
    set(&mut workbook, "A1", "7");
    assert_eq!(value(&workbook, "B1"), n(10.0));
    assert_eq!(value(&workbook, "C1"), n(6.0));
    workbook.apply(Op::CalculateWorkbook).unwrap();
    assert_eq!(value(&workbook, "B1"), n(14.0));
    assert_eq!(value(&workbook, "C1"), n(8.0));
}

// SHEETS-HOME-003, CF-01
#[test]
fn new_rules_win_and_edits_keep_priority_through_undo_and_reopen() {
    let mut workbook = column(&["5"]);
    let make = |id, color| {
        rule(
            id,
            "A1",
            ConditionalEffect::CellValue {
                operator: ValidationOperator::Greater,
                formulas: vec!["=0".into()],
                format: fill(color),
            },
        )
    };
    add_rule(&mut workbook, make("older", "#ff0000"));
    let before = file::to_json(&workbook);
    let added = workbook
        .apply_ops_with_reverse(vec![Op::SetConditionalRule {
            sheet: FIRST.into(),
            rule: make("newer", "#00ff00"),
        }])
        .unwrap();
    let assert_newest = |workbook: &Workbook| {
        let rules = workbook.conditional_rules(FIRST).unwrap();
        assert_eq!(
            rules.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["newer", "older"]
        );
        assert_eq!(
            formats(workbook, "A1")[0].format.fill_color,
            Change::Set("#00ff00".into())
        );
    };
    assert_newest(&workbook);
    let redo = workbook
        .apply_ops_with_reverse(added.reverse)
        .unwrap()
        .reverse;
    assert_eq!(file::to_json(&workbook), before);
    workbook.apply_ops_with_reverse(redo).unwrap();
    add_rule(&mut workbook, make("older", "#0000ff"));
    assert_newest(&workbook);
    assert_newest(&file::from_json(&file::to_json(&workbook)).unwrap());
}

#[test]
fn renaming_a_sheet_rewrites_conditional_and_filter_formulas() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2")]);
    workbook
        .apply(Op::AddSheet {
            id: "two".into(),
            name: "Two".into(),
        })
        .unwrap();
    add_rule(
        &mut workbook,
        rule(
            "custom",
            "A1:A2",
            ConditionalEffect::Condition {
                condition: Condition::CustomFormula {
                    formula: "=Two!A1>1".into(),
                },
                format: bold(),
            },
        ),
    );
    add_rule(
        &mut workbook,
        rule(
            "value",
            "A1:A2",
            ConditionalEffect::CellValue {
                operator: ValidationOperator::Equal,
                formulas: vec!["=Two!$B$1".into()],
                format: bold(),
            },
        ),
    );
    workbook
        .apply(Op::SetFilter {
            sheet: FIRST.into(),
            range: Some(range("A1:A2")),
        })
        .unwrap();
    workbook
        .apply(Op::SetFilterCriteria {
            sheet: FIRST.into(),
            column: 0,
            criteria: Some(usual_sheets::FilterCriteria {
                condition: Some(Condition::CustomFormula {
                    formula: "=Two!A1=0".into(),
                }),
                ..usual_sheets::FilterCriteria::default()
            }),
        })
        .unwrap();
    workbook
        .apply(Op::RenameSheet {
            sheet: "two".into(),
            name: "Other Sheet".into(),
        })
        .unwrap();
    let rules = workbook.conditional_rules(FIRST).unwrap();
    assert!(matches!(
        &rules[1].effect,
        ConditionalEffect::Condition { condition: Condition::CustomFormula { formula }, .. }
            if formula == "='Other Sheet'!A1>1"
    ));
    assert!(matches!(
        &rules[0].effect,
        ConditionalEffect::CellValue { formulas, .. } if formulas == &["='Other Sheet'!$B$1"]
    ));
    let filter = workbook.filter(FIRST).unwrap().unwrap();
    assert_eq!(
        filter.criteria[0].criteria.condition,
        Some(Condition::CustomFormula {
            formula: "='Other Sheet'!A1=0".into()
        })
    );
}

#[test]
fn top_percent_takes_whole_items_and_at_least_one() {
    let values: Vec<String> = (1..=15).map(|i| i.to_string()).collect();
    let values: Vec<&str> = values.iter().map(String::as_str).collect();
    let mut workbook = column(&values);
    let top = |percent, count| ConditionalEffect::Rank {
        bottom: false,
        percent,
        count,
        format: bold(),
    };
    add_rule(&mut workbook, rule("ten", "A1:A15", top(true, 10)));
    // 10% of 15 is 1.5: one item, as Excel.
    assert_eq!(formatted(&workbook, "A1:A15"), ["A15"]);
    add_rule(&mut workbook, rule("ten", "A1:A15", top(true, 1)));
    assert_eq!(formatted(&workbook, "A1:A15"), ["A15"]);
    let refused = workbook.apply(Op::SetConditionalRule {
        sheet: FIRST.into(),
        rule: rule("many", "A1:A15", top(false, 1001)),
    });
    assert!(matches!(refused, Err(Error::InvalidFormat(_))));
}

#[test]
fn cell_value_rules_compare_as_excel_does() {
    let mut workbook = column(&["5", "", "apple", "Apple", "12", "=1/0"]);
    set(&mut workbook, "C1", "10");
    let value_rule = |operator, formulas: &[&str]| ConditionalEffect::CellValue {
        operator,
        formulas: formulas.iter().map(|f| (*f).to_owned()).collect(),
        format: bold(),
    };
    add_rule(
        &mut workbook,
        rule(
            "less",
            "A1:A6",
            value_rule(ValidationOperator::Less, &["=$C$1"]),
        ),
    );
    // An empty cell is 0 to a number; text is above every number; errors never match.
    assert_eq!(formatted(&workbook, "A1:A6"), ["A1", "A2"]);
    add_rule(
        &mut workbook,
        rule(
            "less",
            "A1:A6",
            value_rule(ValidationOperator::Equal, &["=\"APPLE\""]),
        ),
    );
    assert_eq!(formatted(&workbook, "A1:A6"), ["A3", "A4"]);
    add_rule(
        &mut workbook,
        rule(
            "less",
            "A1:A6",
            value_rule(ValidationOperator::Between, &["=20", "=$C$1"]),
        ),
    );
    assert_eq!(formatted(&workbook, "A1:A6"), ["A5"]);
    add_rule(
        &mut workbook,
        rule(
            "less",
            "A1:A6",
            value_rule(ValidationOperator::Outside, &["=0", "=10"]),
        ),
    );
    assert_eq!(formatted(&workbook, "A1:A6"), ["A3", "A4", "A5"]);
    // Relative operands move from the rule's anchor to each cell.
    let mut workbook = book(&[("A1", "1"), ("B1", "1"), ("A2", "2"), ("B2", "3")]);
    add_rule(
        &mut workbook,
        rule(
            "same",
            "A1:A2",
            value_rule(ValidationOperator::Equal, &["=B1"]),
        ),
    );
    assert_eq!(formatted(&workbook, "A1:A2"), ["A1"]);
    let refused = workbook.apply(Op::SetConditionalRule {
        sheet: FIRST.into(),
        rule: rule(
            "bad",
            "A1",
            value_rule(ValidationOperator::Between, &["=1"]),
        ),
    });
    assert!(matches!(refused, Err(Error::InvalidFormat(_))));
}

#[test]
fn date_rules_use_excel_periods_by_the_workbook_clock() {
    // 46_000 is Tuesday 9 December 2025; its week runs from Sunday 45_998 to Saturday 46_004.
    let mut workbook = Workbook::new();
    workbook.set_clock(clock_at(46_000.5));
    let days = [
        45_990.0, 45_996.0, 45_997.0, 45_999.0, 46_000.0, 46_001.0, 46_003.0, 46_006.0, 45_992.0,
        46_022.0, 46_023.0,
    ];
    for (row, day) in (0..).zip(days) {
        set(&mut workbook, &format!("A{}", row + 1), &day.to_string());
    }
    let check = |workbook: &mut Workbook, period, expected: &[f64]| {
        add_rule(
            workbook,
            rule(
                "date",
                "A1:A11",
                ConditionalEffect::DateOccurring {
                    period,
                    format: bold(),
                },
            ),
        );
        let got: Vec<f64> = formats(workbook, "A1:A11")
            .iter()
            .map(|f| days[f.row as usize])
            .collect();
        assert_eq!(got, expected, "{period:?}");
    };
    check(&mut workbook, DatePeriod::Today, &[46_000.0]);
    check(&mut workbook, DatePeriod::Yesterday, &[45_999.0]);
    check(&mut workbook, DatePeriod::Tomorrow, &[46_001.0]);
    check(
        &mut workbook,
        DatePeriod::Last7Days,
        &[45_996.0, 45_997.0, 45_999.0, 46_000.0],
    );
    check(
        &mut workbook,
        DatePeriod::ThisWeek,
        &[45_999.0, 46_000.0, 46_001.0, 46_003.0],
    );
    check(
        &mut workbook,
        DatePeriod::LastWeek,
        &[45_996.0, 45_997.0, 45_992.0],
    );
    check(&mut workbook, DatePeriod::NextWeek, &[46_006.0]);
    // December 2025 is 45_992 (1 December) to 46_022 (31 December).
    check(
        &mut workbook,
        DatePeriod::ThisMonth,
        &[
            45_996.0, 45_997.0, 45_999.0, 46_000.0, 46_001.0, 46_003.0, 46_006.0, 45_992.0,
            46_022.0,
        ],
    );
    check(&mut workbook, DatePeriod::NextMonth, &[46_023.0]);
    check(&mut workbook, DatePeriod::LastMonth, &[45_990.0]);
}

#[test]
fn errors_average_variants_and_stop_if_true() {
    let mut workbook = column(&["1", "2", "3", "4", "10", "=1/0"]);
    add_rule(
        &mut workbook,
        rule(
            "errors",
            "A1:A6",
            ConditionalEffect::Errors {
                errors: true,
                format: bold(),
            },
        ),
    );
    assert_eq!(formatted(&workbook, "A1:A6"), ["A6"]);
    let average = |below, equal, std_dev| ConditionalEffect::Average {
        below,
        equal,
        std_dev,
        format: bold(),
    };
    // The mean of 1, 2, 3, 4, 10 is 4; its population standard deviation is 3.16.
    add_rule(
        &mut workbook,
        rule("errors", "A1:A5", average(false, false, 0)),
    );
    assert_eq!(formatted(&workbook, "A1:A5"), ["A5"]);
    add_rule(
        &mut workbook,
        rule("errors", "A1:A5", average(false, true, 0)),
    );
    assert_eq!(formatted(&workbook, "A1:A5"), ["A4", "A5"]);
    add_rule(
        &mut workbook,
        rule("errors", "A1:A5", average(true, true, 0)),
    );
    assert_eq!(formatted(&workbook, "A1:A5"), ["A1", "A2", "A3", "A4"]);
    add_rule(
        &mut workbook,
        rule("errors", "A1:A5", average(false, false, 1)),
    );
    assert_eq!(formatted(&workbook, "A1:A5"), ["A5"]);
    add_rule(
        &mut workbook,
        rule("errors", "A1:A5", average(true, false, 1)),
    );
    assert_eq!(formatted(&workbook, "A1:A5"), Vec::<String>::new());
    let refused = workbook.apply(Op::SetConditionalRule {
        sheet: FIRST.into(),
        rule: rule("bad", "A1", average(true, false, 4)),
    });
    assert!(matches!(refused, Err(Error::InvalidFormat(_))));

    // A rule that holds and stops keeps lower rules off its cells, data bars too.
    let mut workbook = column(&["1", "5", "9"]);
    add_rule(
        &mut workbook,
        ConditionalRule {
            stop_if_true: true,
            ..rule(
                "big",
                "A1:A3",
                ConditionalEffect::CellValue {
                    operator: ValidationOperator::Greater,
                    formulas: vec!["=4".into()],
                    format: fill("#ff0000"),
                },
            )
        },
    );
    add_rule(
        &mut workbook,
        rule(
            "bar",
            "A1:A3",
            ConditionalEffect::DataBar {
                color: "#0000ff".into(),
                negative_color: None,
                min: None,
                max: None,
                bar_only: false,
                gradient: false,
                legacy: false,
            },
        ),
    );
    workbook
        .apply(Op::MoveConditionalRule {
            sheet: FIRST.into(),
            id: "big".into(),
            to: 0,
        })
        .unwrap();
    let shown = formats(&workbook, "A1:A3");
    assert!(shown[0].data_bar.is_some());
    assert!(shown[1].data_bar.is_none() && shown[2].data_bar.is_none());
    assert_eq!(shown[2].format.fill_color, Change::Set("#ff0000".into()));
}

// SHEETS-HOME-003, CF-03
#[test]
fn automatic_data_bars_keep_a_signed_axis_and_gradient_across_reopen() {
    let mut workbook = column(&["-20", "0", "20", "40"]);
    add_rule(
        &mut workbook,
        rule(
            "bar",
            "A1:A5",
            ConditionalEffect::DataBar {
                color: "#638ec6".into(),
                gradient: true,
                negative_color: None,
                min: None,
                max: None,
                bar_only: false,
                legacy: false,
            },
        ),
    );
    let workbook = file::from_json(&file::to_json(&workbook)).unwrap();
    let bars = formats(&workbook, "A1:A5");
    assert_eq!(bars.len(), 4);
    for (entry, sign, color) in [
        (&bars[0], -1.0, "#ff0000"),
        (&bars[1], 0.0, "#638ec6"),
        (&bars[2], 1.0, "#638ec6"),
        (&bars[3], 2.0, "#638ec6"),
    ] {
        let bar = entry.data_bar.as_ref().unwrap();
        assert_eq!(bar.color, color);
        assert!(bar.gradient);
        assert!((bar.axis - 1.0 / 3.0).abs() <= f64::EPSILON);
        assert!((bar.fraction - sign / 3.0).abs() <= f64::EPSILON);
    }
}

#[test]
fn scales_bars_and_icons_take_excel_thresholds() {
    let mut workbook = column(&["0", "10", "20", "30", "100"]);
    let stop = |at, color: &str| ColorStop {
        at,
        color: color.into(),
    };
    add_rule(
        &mut workbook,
        rule(
            "scale",
            "A1:A5",
            ConditionalEffect::ColorScale {
                stops: vec![
                    stop(Threshold::Min, "#000000"),
                    stop(Threshold::Percentile { value: 50.0 }, "#808080"),
                    stop(Threshold::Max, "#ffffff"),
                ],
            },
        ),
    );
    let colors: Vec<Change<String>> = formats(&workbook, "A1:A5")
        .into_iter()
        .map(|f| f.format.fill_color)
        .collect();
    // The 50th percentile is 20, Excel's default midpoint: not the middle of 0 and 100.
    assert_eq!(colors[2], Change::Set("#808080".into()));
    assert_eq!(colors[1], Change::Set("#404040".into()));
    assert_eq!(colors[4], Change::Set("#ffffff".into()));

    add_rule(
        &mut workbook,
        rule(
            "scale",
            "A1:A5",
            ConditionalEffect::DataBar {
                color: "#0000ff".into(),
                negative_color: Some("#ff0000".into()),
                min: Some(Threshold::Number { value: 10.0 }),
                max: Some(Threshold::Formula {
                    formula: "=$A$4".into(),
                }),
                bar_only: true,
                gradient: false,
                legacy: false,
            },
        ),
    );
    let bars: Vec<f64> = formats(&workbook, "A1:A5")
        .into_iter()
        .map(|f| {
            assert!(f.hide_value);
            f.data_bar.unwrap().fraction
        })
        .collect();
    assert_eq!(bars, [0.0, 0.0, 0.5, 1.0, 1.0]);

    add_rule(
        &mut workbook,
        rule(
            "scale",
            "A1:A5",
            ConditionalEffect::Icons {
                set: IconSet::ThreeArrows,
                thresholds: vec![
                    Threshold::Number { value: 10.0 },
                    Threshold::Percentile { value: 80.0 },
                ],
                reverse: false,
                icon_only: false,
            },
        ),
    );
    let icons: Vec<u32> = formats(&workbook, "A1:A5")
        .into_iter()
        .map(|f| f.icon.unwrap().index)
        .collect();
    // The 80th percentile of 0, 10, 20, 30, 100 is 44.
    assert_eq!(icons, [0, 1, 1, 1, 2]);
    let refused = workbook.apply(Op::SetConditionalRule {
        sheet: FIRST.into(),
        rule: rule(
            "bad",
            "A1",
            ConditionalEffect::Icons {
                set: IconSet::ThreeArrows,
                thresholds: vec![Threshold::Min, Threshold::Max],
                reverse: false,
                icon_only: false,
            },
        ),
    });
    assert!(matches!(refused, Err(Error::InvalidFormat(_))));
}

#[test]
fn rules_written_by_earlier_versions_still_read() {
    let rule: ConditionalRule = serde_json::from_str(
        r##"{"id":"s","ranges":[{"startRow":0,"startCol":0,"endRow":1,"endCol":0}],
            "effect":{"type":"colorScale","stops":[{"percent":0,"color":"#000000"},
            {"percent":100,"color":"#ffffff"}]}}"##,
    )
    .unwrap();
    assert!(matches!(
        &rule.effect,
        ConditionalEffect::ColorScale { stops }
            if stops[1].at == Threshold::Percent { value: 100.0 }
    ));
    let rule: ConditionalRule = serde_json::from_str(
        r#"{"id":"i","ranges":[{"startRow":0,"startCol":0,"endRow":1,"endCol":0}],
            "effect":{"type":"icons","set":"threeFlags","thresholds":[33,67],"reverse":false}}"#,
    )
    .unwrap();
    assert!(matches!(
        &rule.effect,
        ConditionalEffect::Icons { thresholds, .. }
            if thresholds[0] == Threshold::Percent { value: 33.0 }
    ));
}

fn name(id: &str, name: &str, refers_to: &str, scope: Option<&str>) -> DefinedName {
    DefinedName {
        id: id.into(),
        name: name.into(),
        sheet: scope.unwrap_or(FIRST).into(),
        refers_to: refers_to.into(),
        comment: None,
        scope: scope.map(Into::into),
        anchor: None,
    }
}

fn define(workbook: &mut Workbook, definition: DefinedName) -> Result<(), Error> {
    workbook.apply(Op::SetDefinedName { definition })
}

#[test]
fn a_sheet_name_comes_before_the_workbook_name_on_its_sheet() {
    let mut workbook = book(&[("A1", "=Rate*2"), ("B1", "=Two!Rate")]);
    workbook
        .apply(Op::AddSheet {
            id: "two".into(),
            name: "Two".into(),
        })
        .unwrap();
    set_on(&mut workbook, "two", "A1", "=Rate*2");
    define(&mut workbook, name("global", "Rate", "=10", None)).unwrap();
    define(&mut workbook, name("local", "rate", "=3", Some("two"))).unwrap();
    assert_eq!(value(&workbook, "A1"), n(20.0));
    assert_eq!(value_on(&workbook, "two", "A1"), n(6.0));
    assert_eq!(value(&workbook, "B1"), n(3.0));
    // The same name twice in one scope is refused, without case.
    assert!(matches!(
        define(&mut workbook, name("again", "RATE", "=1", Some("two"))),
        Err(Error::DuplicateDefinedName(_))
    ));
    // A table can share no name of any scope.
    assert!(matches!(
        workbook.apply(Op::AddTable {
            sheet: FIRST.into(),
            id: "t".into(),
            range: range("D1:D2"),
            name: "Rate".into(),
            has_header: false,
        }),
        Err(Error::DuplicateTableName(_))
    ));

    // Renaming the sheet's name rewrites its sheet's formulas and `Sheet!Name`, not others.
    define(&mut workbook, name("local", "Tax", "=3", Some("two"))).unwrap();
    assert_eq!(workbook.cell("two", 0, 0).unwrap().unwrap().input, "=Tax*2");
    assert_eq!(
        workbook.cell(FIRST, 0, 0).unwrap().unwrap().input,
        "=Rate*2"
    );
    assert_eq!(
        workbook.cell(FIRST, 0, 1).unwrap().unwrap().input,
        "=Two!Tax"
    );
    assert_eq!(value(&workbook, "B1"), n(3.0));
    // `Sheet!Name` reaches only the sheet's own names.
    set(&mut workbook, "C1", "=Two!Rate");
    assert_eq!(value(&workbook, "C1"), NAME);

    // Duplicating the sheet copies its names, scoped to the copy.
    workbook
        .apply(Op::DuplicateSheet {
            sheet: "two".into(),
            id: "three".into(),
        })
        .unwrap();
    let copied = workbook
        .defined_names()
        .into_iter()
        .find(|d| d.scope.as_deref() == Some("three"))
        .unwrap();
    assert_eq!(copied.id, "three:local");
    assert_eq!(value_on(&workbook, "three", "A1"), n(6.0));

    // Removing a sheet removes its names.
    workbook
        .apply(Op::RemoveSheet {
            sheet: "two".into(),
        })
        .unwrap();
    assert!(
        workbook
            .defined_names()
            .iter()
            .all(|d| d.scope.as_deref() != Some("two"))
    );
    let json = file::to_json(&workbook);
    assert_eq!(file::from_json(&json).unwrap(), workbook);
}

#[test]
fn a_qualified_name_survives_structural_edits_of_its_sheet() {
    let mut workbook = book(&[("A1", "=Two!Rate+1")]);
    workbook
        .apply(Op::AddSheet {
            id: "two".into(),
            name: "Two".into(),
        })
        .unwrap();
    define(
        &mut workbook,
        name("local", "Rate", "=Two!$B$2", Some("two")),
    )
    .unwrap();
    set_on(&mut workbook, "two", "B2", "4");
    assert_eq!(value(&workbook, "A1"), n(5.0));
    workbook
        .apply(Op::InsertColumns {
            sheet: "two".into(),
            at: 0,
            count: 1,
        })
        .unwrap();
    assert_eq!(
        workbook.cell(FIRST, 0, 0).unwrap().unwrap().input,
        "=Two!Rate+1"
    );
    assert_eq!(value(&workbook, "A1"), n(5.0));
}

fn validation(criteria: ValidationCriteria, style: ValidationAlertStyle) -> DataValidation {
    DataValidation {
        criteria,
        ignore_blank: true,
        in_cell_dropdown: true,
        input_message: None,
        error_alert: Some(ValidationAlert {
            style,
            message: None,
        }),
    }
}

#[test]
fn information_and_any_value_rules_never_refuse_typing() {
    let mut workbook = Workbook::new();
    let whole = ValidationCriteria::WholeNumber {
        comparison: usual_sheets::ValidationComparison {
            operator: ValidationOperator::Greater,
            first: usual_sheets::ValidationBound::Value { value: 5.0 },
            second: None,
        },
    };
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("A1"),
            rule: Some(validation(whole.clone(), ValidationAlertStyle::Information)),
        })
        .unwrap();
    let result = workbook
        .validate_cell_input(FIRST, CellRef { row: 0, col: 0 }, "2")
        .unwrap();
    assert!(!result.valid);
    assert_eq!(
        result.alert.unwrap().style,
        ValidationAlertStyle::Information
    );
    set(&mut workbook, "A1", "2");
    assert_eq!(value(&workbook, "A1"), n(2.0));
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("A2"),
            rule: Some(validation(
                ValidationCriteria::Any,
                ValidationAlertStyle::Blocking,
            )),
        })
        .unwrap();
    set(&mut workbook, "A2", "anything");
    assert_eq!(value(&workbook, "A2"), t("anything"));
    // Typing is checked as it is entered: "$7" is the number 7.
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("A3"),
            rule: Some(validation(whole, ValidationAlertStyle::Blocking)),
        })
        .unwrap();
    assert!(
        workbook
            .validate_cell_input(FIRST, CellRef { row: 2, col: 0 }, "$7")
            .unwrap()
            .valid
    );
    assert!(matches!(
        workbook.apply(common_set("A3", "$4")),
        Err(Error::DataValidationFailed)
    ));
    let json = file::to_json(&workbook);
    assert_eq!(file::from_json(&json).unwrap(), workbook);
}

fn common_set(address: &str, input: &str) -> Op {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    Op::SetCell {
        sheet: FIRST.into(),
        row,
        col,
        input: input.into(),
    }
}

#[test]
fn a_list_without_its_dropdown_still_validates_and_is_saved() {
    let mut workbook = Workbook::new();
    let rule = DataValidation {
        in_cell_dropdown: false,
        ..validation(
            ValidationCriteria::List {
                source: usual_sheets::ValidationList::Values {
                    values: vec!["Yes".into(), "No".into()],
                },
            },
            ValidationAlertStyle::Blocking,
        )
    };
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("A1:A3"),
            rule: Some(rule.clone()),
        })
        .unwrap();
    assert!(matches!(
        workbook.apply(common_set("A1", "Maybe")),
        Err(Error::DataValidationFailed)
    ));
    assert_eq!(
        workbook
            .data_validation(FIRST, CellRef { row: 1, col: 0 })
            .unwrap(),
        Some(rule)
    );
    let json = file::to_json(&workbook);
    assert!(json.contains("\"inCellDropdown\":false"));
    assert_eq!(file::from_json(&json).unwrap(), workbook);
}

#[test]
fn every_new_kind_of_rule_comes_back_from_the_file() {
    let mut workbook = column(&["1", "2", "3"]);
    workbook.set_clock(clock_at(46_000.0));
    let effects = [
        ConditionalEffect::CellValue {
            operator: ValidationOperator::Between,
            formulas: vec!["=1".into(), "=B1".into()],
            format: bold(),
        },
        ConditionalEffect::DateOccurring {
            period: DatePeriod::NextMonth,
            format: bold(),
        },
        ConditionalEffect::Errors {
            errors: false,
            format: bold(),
        },
        ConditionalEffect::Average {
            below: true,
            equal: false,
            std_dev: 2,
            format: bold(),
        },
        ConditionalEffect::DataBar {
            color: "#123456".into(),
            negative_color: Some("#ff0000".into()),
            min: Some(Threshold::Percent { value: 10.0 }),
            max: Some(Threshold::Max),
            bar_only: true,
            gradient: false,
            legacy: false,
        },
        ConditionalEffect::ColorScale {
            stops: vec![
                ColorStop {
                    at: Threshold::Number { value: 1.0 },
                    color: "#000000".into(),
                },
                ColorStop {
                    at: Threshold::Formula {
                        formula: "=MAX($A$1:$A$3)".into(),
                    },
                    color: "#ffffff".into(),
                },
            ],
        },
        ConditionalEffect::Icons {
            set: IconSet::FiveBoxes,
            thresholds: vec![
                Threshold::Percent { value: 20.0 },
                Threshold::Percentile { value: 40.0 },
                Threshold::Number { value: 2.5 },
                Threshold::Formula {
                    formula: "=3".into(),
                },
            ],
            reverse: true,
            icon_only: true,
        },
    ];
    for (i, effect) in effects.into_iter().enumerate() {
        add_rule(
            &mut workbook,
            ConditionalRule {
                stop_if_true: i % 2 == 0,
                ..rule(&format!("r{i}"), "A1:A3", effect)
            },
        );
    }
    let json = file::to_json(&workbook);
    let read = file::from_json(&json).unwrap();
    assert_eq!(
        read.conditional_rules(FIRST),
        workbook.conditional_rules(FIRST)
    );
    assert_eq!(file::to_json(&read), json);
}

#[test]
fn cell_styles_draw_their_borders_and_accents_follow_the_theme() {
    use usual_sheets::{BorderStyle, CellStyle, theme_colors};

    let mut workbook = Workbook::new();
    let style = |workbook: &mut Workbook, area: &str, style| {
        workbook
            .apply(Op::ApplyCellStyle {
                sheet: FIRST.into(),
                range: range(area),
                style,
            })
            .unwrap();
    };
    style(&mut workbook, "A1:B1", CellStyle::Heading1);
    let format = workbook.format(FIRST, 0, 0).unwrap();
    assert_eq!(format.bold, Some(true));
    assert_eq!(format.font_size, Some(15.0));
    assert_eq!(format.text_color.as_deref(), Some("#44546a"));
    let borders = workbook.borders(FIRST).unwrap();
    // The thick accent line under both cells (the line below row 0 is horizontal row 1).
    let below: Vec<_> = borders
        .horizontal
        .iter()
        .filter(|edge| edge.row == 1)
        .collect();
    assert_eq!(below.len(), 2);
    assert_eq!(below[0].border.style, BorderStyle::SolidThick);
    assert_eq!(below[0].border.color, "#4472c4");

    style(&mut workbook, "D2:E3", CellStyle::Input);
    let borders = workbook.borders(FIRST).unwrap();
    let thin = |edges: &[usual_sheets::BorderEdge]| {
        edges
            .iter()
            .filter(|e| e.border.color == "#7f7f7f" && e.border.style == BorderStyle::Solid)
            .count()
    };
    // Every edge of the four cells: 3 horizontal lines and 3 vertical ones, 2 cells long.
    assert_eq!(thin(&borders.horizontal), 6);
    assert_eq!(thin(&borders.vertical), 6);

    style(
        &mut workbook,
        "G1",
        CellStyle::Accent {
            accent: 1,
            tint: 20,
        },
    );
    style(
        &mut workbook,
        "G2",
        CellStyle::Accent {
            accent: 1,
            tint: 60,
        },
    );
    let light = workbook.format(FIRST, 0, 6).unwrap();
    let medium = workbook.format(FIRST, 1, 6).unwrap();
    // "20% - Accent1" is Blue, Accent 1, Lighter 80%; "60% - Accent1" takes white text.
    assert_eq!(light.fill_color.as_deref(), Some("#dae3f3"));
    assert_eq!(light.text_color.as_deref(), Some("#000000"));
    assert_eq!(medium.text_color.as_deref(), Some("#ffffff"));
    let blue = &theme_colors()[4];
    assert_eq!(blue.shades[0], "#dae3f3");
    assert_eq!(theme_colors()[0].shades[0], "#f2f2f2");

    style(&mut workbook, "H1", CellStyle::CommaZero);
    let comma = workbook.format(FIRST, 0, 7).unwrap().number_format.unwrap();
    assert_eq!(
        comma.pattern.as_deref(),
        Some(r#"_(* #,##0_);_(* \(#,##0\);_(* "-"_);_(@_)"#)
    );
    // Normal takes every style off again, borders too.
    style(&mut workbook, "A1:H3", CellStyle::Normal);
    assert!(workbook.formats(FIRST).unwrap().is_empty());
    let borders = workbook.borders(FIRST).unwrap();
    assert!(borders.horizontal.is_empty() && borders.vertical.is_empty());
}

fn png() -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// A new workbook given the bytes of `picture` (CHANGE-ASSET-001).
fn pictured() -> Workbook {
    let mut workbook = Workbook::new();
    workbook
        .add_asset(&png(), usual_sheets::ImageFormat::Png)
        .unwrap();
    workbook
}

fn picture(id: &str) -> usual_sheets::Drawing {
    usual_sheets::Drawing {
        details: usual_sheets::DrawingDetails::default(),
        id: id.into(),
        placement: usual_sheets::DrawingPlacement::OverCells {
            anchor: usual_sheets::ChartAnchor {
                row: 0,
                col: 0,
                dx: 0,
                dy: 0,
            },
            width: 50,
            height: 50,
        },
        content: usual_sheets::DrawingContent::Picture {
            format: usual_sheets::ImageFormat::Png,
            asset: usual_ooxml::asset::id(&png()),
            alt_text: String::new(),
        },
        rotation: 0.0,
        flip_horizontal: false,
        flip_vertical: false,
        lock_aspect: false,
        z: 0,
    }
}

#[test]
fn drawings_move_and_change_their_stacking_order_without_their_content() {
    use usual_sheets::DrawingPlacement;

    let mut workbook = pictured();
    for id in ["a", "b", "c"] {
        workbook
            .apply(Op::SetDrawing {
                sheet: FIRST.into(),
                drawing: picture(id),
            })
            .unwrap();
    }
    let order = |workbook: &Workbook| -> Vec<String> {
        workbook
            .drawings(FIRST)
            .unwrap()
            .into_iter()
            .map(|d| d.id)
            .collect()
    };
    workbook
        .apply(Op::ReorderDrawing {
            sheet: FIRST.into(),
            id: "a".into(),
            to: 2,
        })
        .unwrap();
    assert_eq!(order(&workbook), ["b", "c", "a"]);
    assert!(matches!(
        workbook.apply(Op::ReorderDrawing {
            sheet: FIRST.into(),
            id: "a".into(),
            to: 3,
        }),
        Err(Error::Bounds(_))
    ));
    let cell = CellRef { row: 4, col: 2 };
    workbook
        .apply(Op::MoveDrawing {
            sheet: FIRST.into(),
            id: "b".into(),
            placement: DrawingPlacement::InCell { cell },
        })
        .unwrap();
    let moved = &workbook.drawings(FIRST).unwrap()[0];
    assert_eq!(moved.placement, DrawingPlacement::InCell { cell });
    assert_eq!(moved.content, picture("b").content);
    // A second picture cannot take the same cell.
    assert!(
        workbook
            .apply(Op::MoveDrawing {
                sheet: FIRST.into(),
                id: "c".into(),
                placement: DrawingPlacement::InCell { cell },
            })
            .is_err()
    );
}

#[test]
fn checkboxes_skip_merged_cells_and_their_dependents_follow() {
    let mut workbook = book(&[("D1", "=COUNTIF(A1:A3,FALSE)"), ("A2", "keep")]);
    workbook
        .apply(Op::Merge {
            sheet: FIRST.into(),
            range: range("B1:B2"),
            how: usual_sheets::MergeHow::All,
        })
        .unwrap();
    workbook
        .apply(Op::SetCheckboxes {
            sheet: FIRST.into(),
            ranges: vec![range("A1:B3")],
            enabled: true,
        })
        .unwrap();
    assert_eq!(value(&workbook, "A1"), usual_sheets::Value::Bool(false));
    assert_eq!(value(&workbook, "A2"), t("keep"));
    assert_eq!(value(&workbook, "B1"), usual_sheets::Value::Bool(false));
    assert!(workbook.cell(FIRST, 1, 1).unwrap().is_none());
    assert_eq!(value(&workbook, "D1"), n(2.0));
    workbook
        .apply(Op::ToggleCheckboxes {
            sheet: FIRST.into(),
            ranges: vec![range("A1")],
        })
        .unwrap();
    assert_eq!(value(&workbook, "D1"), n(1.0));
}

#[test]
fn pages_fit_to_a_number_of_pages_with_custom_margins_and_no_less_than_ten_percent() {
    use usual_sheets::{PageMargins, PageScale, PageSetup, PrintPlanRequest, PrintScope};

    let mut workbook = Workbook::new();
    // 40 columns of 64 pixels and 2 rows.
    set(&mut workbook, "AN2", "end");
    let plan = |workbook: &Workbook, setup: PageSetup| {
        workbook
            .print_plan(&PrintPlanRequest {
                sheet: FIRST.into(),
                scope: PrintScope::Sheet,
                selection: None,
                ignore_print_area: None,
                setup: Some(setup),
                fields: None,
            })
            .unwrap()
    };
    let margins = PageMargins::Custom {
        top: 0.5,
        bottom: 0.5,
        left: 0.25,
        right: 0.75,
    };
    let pages = plan(
        &workbook,
        PageSetup {
            margins,
            scale: PageScale::FitTo {
                width: 2,
                height: 0,
            },
            ..PageSetup::default()
        },
    );
    // Letter is 8.5 inches wide: 7.5 inches of room, 720 pixels; two pages hold 1,440.
    assert_eq!(pages.len(), 2);
    assert!((pages[0].scale - 1440.0 / 2560.0).abs() < 1e-9);
    assert!((pages[0].offset_x - 24.0).abs() < 1e-9);
    assert!((pages[0].offset_y - 48.0).abs() < 1e-9);
    // Very wide content is not scaled below 10 percent: it takes more pages instead.
    set(&mut workbook, "ZZ2", "far");
    let pages = plan(
        &workbook,
        PageSetup {
            scale: PageScale::FitColumns,
            ..PageSetup::default()
        },
    );
    assert!((pages[0].scale - 0.1).abs() < 1e-9);
    assert!(pages.len() > 1);
}

#[test]
fn a_list_can_come_from_a_name_and_offers_its_choices() {
    let mut workbook = book(&[("E1", "Apple"), ("E2", "Pear"), ("E3", ""), ("E4", "=1/0")]);
    define(&mut workbook, name("fruits", "Fruits", "=$E$1:$E$4", None)).unwrap();
    let list = |formula: &str| {
        validation(
            ValidationCriteria::List {
                source: usual_sheets::ValidationList::Formula {
                    formula: formula.into(),
                },
            },
            ValidationAlertStyle::Blocking,
        )
    };
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("A1:A3"),
            rule: Some(list("=Fruits")),
        })
        .unwrap();
    let at = CellRef { row: 1, col: 0 };
    assert_eq!(
        workbook.validation_choices(FIRST, at).unwrap(),
        ["Apple", "Pear"]
    );
    set(&mut workbook, "A2", "pear");
    assert!(matches!(
        workbook.apply(common_set("A2", "Plum")),
        Err(Error::DataValidationFailed)
    ));
    // The list follows its cells.
    set(&mut workbook, "E3", "Plum");
    set(&mut workbook, "A2", "Plum");
    assert_eq!(value(&workbook, "A2"), t("Plum"));
    // Relative references move from the rule's first cell.
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("C1:C2"),
            rule: Some(list("=E1:E2")),
        })
        .unwrap();
    assert_eq!(
        workbook
            .validation_choices(FIRST, CellRef { row: 1, col: 2 })
            .unwrap(),
        ["Pear", "Plum"]
    );
    // A list without its dropdown offers nothing to pick from.
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("D1"),
            rule: Some(DataValidation {
                in_cell_dropdown: false,
                ..list("=Fruits")
            }),
        })
        .unwrap();
    assert!(
        workbook
            .validation_choices(FIRST, CellRef { row: 0, col: 3 })
            .unwrap()
            .is_empty()
    );
    let json = file::to_json(&workbook);
    assert_eq!(file::from_json(&json).unwrap(), workbook);
}

#[test]
fn a_relative_name_reads_from_the_cell_using_it() {
    // Defined at B2 as =A1: the cell up and to the left of where it is used.
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("B1", "10"), ("C5", "7")]);
    let left_up = DefinedName {
        anchor: Some(CellRef { row: 1, col: 1 }),
        ..name("n1", "LeftUp", "=A1", None)
    };
    define(&mut workbook, left_up).unwrap();
    set(&mut workbook, "B2", "=LeftUp");
    set(&mut workbook, "B3", "=LeftUp");
    set(&mut workbook, "C2", "=LeftUp*2");
    set(&mut workbook, "D6", "=LeftUp+$A$1");
    assert_eq!(value(&workbook, "B2"), n(1.0));
    assert_eq!(value(&workbook, "B3"), n(2.0));
    assert_eq!(value(&workbook, "C2"), n(20.0));
    assert_eq!(value(&workbook, "D6"), n(8.0));
    // Its cells are read as a formula's are: changing one works the formula out again.
    set(&mut workbook, "A2", "5");
    assert_eq!(value(&workbook, "B3"), n(5.0));
    // Used in A1, it wraps round to the sheet's last row and column, as Excel's do.
    set(&mut workbook, "A1", "=ROW(LeftUp)");
    assert_eq!(value(&workbook, "A1"), n(1_048_576.0));
    // `$` coordinates stay where they are.
    let fixed = DefinedName {
        anchor: Some(CellRef { row: 1, col: 1 }),
        ..name("n2", "FirstColumn", "=$A2", None)
    };
    define(&mut workbook, fixed).unwrap();
    set(&mut workbook, "E2", "=FirstColumn");
    assert_eq!(value(&workbook, "E2"), n(5.0));
}

#[test]
fn a_name_without_an_anchor_reads_its_references_as_written() {
    let mut workbook = book(&[("A1", "4")]);
    define(&mut workbook, name("n1", "First", "=A1", None)).unwrap();
    set(&mut workbook, "C9", "=First");
    assert_eq!(value(&workbook, "C9"), n(4.0));
}

#[test]
fn a_relative_name_keeps_its_cells_when_rows_are_inserted() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2")]);
    let above = DefinedName {
        anchor: Some(CellRef { row: 1, col: 0 }),
        ..name("n1", "Above", "=A1", None)
    };
    define(&mut workbook, above).unwrap();
    set(&mut workbook, "A3", "=Above");
    assert_eq!(value(&workbook, "A3"), n(2.0));
    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 0,
            count: 1,
        })
        .unwrap();
    let moved = &workbook.defined_names()[0];
    assert_eq!(moved.refers_to, "=A2");
    assert_eq!(moved.anchor, Some(CellRef { row: 2, col: 0 }));
    assert_eq!(value(&workbook, "A4"), n(2.0));
}

#[test]
fn a_name_can_start_with_a_backslash() {
    let mut workbook = book(&[("A1", "3")]);
    define(&mut workbook, name("n1", r"\Rate", "=$A$1*2", None)).unwrap();
    define(&mut workbook, name("n2", r"\x.1", "=10", None)).unwrap();
    set(&mut workbook, "B1", r"=\Rate+\x.1");
    assert_eq!(value(&workbook, "B1"), n(16.0));
    for bad in [r"\", r"\a b", r"a\b", r"\\a"] {
        assert!(
            matches!(
                define(&mut workbook, name("bad", bad, "=1", None)),
                Err(Error::InvalidDefinedName(_))
            ),
            "{bad}"
        );
    }
}

#[test]
fn a_formula_is_worked_out_in_a_cell_without_being_put_there() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("A3", "3")]);
    let left_up = DefinedName {
        anchor: Some(CellRef { row: 1, col: 1 }),
        ..name("n1", "LeftUp", "=A1", None)
    };
    define(&mut workbook, left_up).unwrap();
    let at = CellRef { row: 2, col: 1 };
    assert_eq!(
        workbook.evaluate_formula(FIRST, at, "=SUM(A1:A3)").unwrap(),
        [n(6.0)]
    );
    assert_eq!(
        workbook.evaluate_formula(FIRST, at, "=A1:A3").unwrap(),
        [n(1.0), n(2.0), n(3.0)]
    );
    assert_eq!(
        workbook.evaluate_formula(FIRST, at, "=LeftUp").unwrap(),
        [n(2.0)]
    );
    assert_eq!(value(&workbook, "B3"), usual_sheets::Value::Empty);
    assert!(workbook.evaluate_formula("unknown", at, "=1").is_err());
}

fn shape(id: &str, rotation: f64) -> usual_sheets::Drawing {
    usual_sheets::Drawing {
        details: usual_sheets::DrawingDetails::default(),
        id: id.into(),
        content: usual_sheets::DrawingContent::Shape {
            shape: "Line".into(),
            text: String::new(),
            style: usual_sheets::DrawingStyle::default(),
        },
        rotation,
        flip_horizontal: true,
        flip_vertical: true,
        lock_aspect: true,
        ..picture(id)
    }
}

#[test]
fn drawings_turn_flip_and_keep_their_aspect_through_the_file() {
    let mut workbook = pictured();
    for (id, rotation) in [("a", 450.0), ("b", -90.0), ("c", 360.0)] {
        workbook
            .apply(Op::SetDrawing {
                sheet: FIRST.into(),
                drawing: shape(id, rotation),
            })
            .unwrap();
    }
    let drawings = workbook.drawings(FIRST).unwrap();
    let turns: Vec<f64> = drawings.iter().map(|d| d.rotation).collect();
    assert_eq!(turns, [90.0, 270.0, 0.0]);
    assert!(
        drawings
            .iter()
            .all(|d| d.flip_horizontal && d.flip_vertical && d.lock_aspect)
    );
    let json = file::to_json(&workbook);
    // No rotation is not written.
    assert_eq!(json.matches("\"rotation\"").count(), 2);
    assert_eq!(file::from_json(&json).unwrap(), workbook);

    for rotation in [f64::NAN, f64::INFINITY] {
        assert!(matches!(
            workbook.apply(Op::SetDrawing {
                sheet: FIRST.into(),
                drawing: shape("d", rotation),
            }),
            Err(Error::InvalidFormat(_))
        ));
    }
    // A turned picture cannot go into a cell.
    workbook
        .apply(Op::SetDrawing {
            sheet: FIRST.into(),
            drawing: usual_sheets::Drawing {
                rotation: 30.0,
                ..picture("p")
            },
        })
        .unwrap();
    assert!(matches!(
        workbook.apply(Op::MoveDrawing {
            sheet: FIRST.into(),
            id: "p".into(),
            placement: usual_sheets::DrawingPlacement::InCell {
                cell: CellRef { row: 3, col: 3 },
            },
        }),
        Err(Error::InvalidFormat(_))
    ));
}

/// Sales by region, rep and year, with a row whose region is blank.
fn sales() -> Workbook {
    book(&[
        ("A1", "Region"),
        ("B1", "Rep"),
        ("C1", "Sales"),
        ("D1", "Year"),
        ("A2", "East"),
        ("B2", "Ann"),
        ("C2", "10"),
        ("D2", "2020"),
        ("A3", "East"),
        ("B3", "Bob"),
        ("C3", "30"),
        ("D3", "2021"),
        ("A4", "West"),
        ("B4", "Cy"),
        ("C4", "20"),
        ("D4", "2020"),
        ("B5", "Dee"),
        ("C5", "5"),
        ("D5", "2021"),
        ("A6", "West"),
        ("B6", "Ann"),
        ("C6", "40"),
        ("D6", "2021"),
    ])
}

fn sales_pivot(
    rows: Vec<u32>,
    columns: Vec<u32>,
    show_as: usual_sheets::PivotShowAs,
    sort: Option<usual_sheets::PivotSort>,
) -> usual_sheets::PivotTable {
    usual_sheets::PivotTable {
        name: None,
        design: None,
        label_filters: vec![],
        id: "p".into(),
        anchor: CellRef { row: 0, col: 8 },
        source: usual_sheets::PivotSource::Range {
            sheet: FIRST.into(),
            range: range("A1:D6"),
        },
        rows,
        columns,
        measures: vec![usual_sheets::PivotMeasure {
            base_field: None,
            base_item: None,
            field: 2,
            aggregate: usual_sheets::PivotAggregate::Sum,
            show_as,
            name: None,
        }],
        filters: vec![],
        sort,
        value_filters: vec![],
    }
}

fn pivot_on(workbook: &mut Workbook, pivot: usual_sheets::PivotTable) -> usual_sheets::PivotData {
    workbook
        .apply(Op::SetPivotTable {
            sheet: FIRST.into(),
            pivot,
        })
        .unwrap();
    workbook.pivot_data(FIRST, "p").unwrap()
}

/// The row items as "label depth total" lines, blank as "(blank)", outer items with " +".
fn items(data: &usual_sheets::PivotData) -> Vec<String> {
    data.row_items
        .iter()
        .map(|item| {
            let label = match &item.label {
                usual_sheets::Value::Empty => "(blank)".to_owned(),
                usual_sheets::Value::Text(text) => text.clone(),
                other => format!("{other:?}"),
            };
            let total = item.totals[0].unwrap_or(f64::NAN);
            let outer = if item.leaf { "" } else { " +" };
            format!("{label} {} {total}{outer}", item.depth)
        })
        .collect()
}

#[test]
fn pivot_labels_and_details_keep_the_same_source_rows() {
    use usual_sheets::{PivotFilter, PivotShowAs, Value};

    let mut workbook = sales();
    let mut pivot = sales_pivot(vec![0], vec![3], PivotShowAs::Normal, None);
    pivot.label_filters.push(PivotFilter {
        field: 0,
        selected: vec![Value::Text("east".into())],
    });
    let data = pivot_on(&mut workbook, pivot.clone());
    assert_eq!(items(&data), ["East 0 40"]);
    assert_eq!(data.source_rows, [1, 2]);

    pivot.label_filters[0].selected.clear();
    let empty = pivot_on(&mut workbook, pivot);
    assert!(empty.source_rows.is_empty());
    assert!(empty.row_items.is_empty());
}

// SHEETS-PIVOT-002
#[test]
fn pivot_show_values_as_compares_peers_and_uses_aggregate_parent_totals() {
    use usual_sheets::{PivotAggregate, PivotShowAs as As, Value};

    let mut workbook = sales();
    let mut pivot = sales_pivot(vec![0], vec![], As::RunningTotalIn, None);
    pivot.measures[0].base_field = Some(0);
    let data = pivot_on(&mut workbook, pivot.clone());
    assert_eq!(data.values, [[Some(40.0)], [Some(100.0)], [Some(105.0)]]);

    pivot.measures[0].show_as = As::RankLargestToSmallest;
    let data = pivot_on(&mut workbook, pivot.clone());
    assert_eq!(data.values, [[Some(2.0)], [Some(1.0)], [Some(3.0)]]);

    pivot.measures[0].show_as = As::DifferenceFrom;
    pivot.measures[0].base_item = Some(serde_json::to_string(&Value::Text("East".into())).unwrap());
    let data = pivot_on(&mut workbook, pivot);
    assert_eq!(data.values, [[Some(0.0)], [Some(20.0)], [Some(-35.0)]]);

    // Average of East (10, 30) is 20. Each column uses that aggregate as its denominator.
    let mut pivot = sales_pivot(vec![], vec![0, 3], As::PercentOfParentColumnTotal, None);
    pivot.measures[0].aggregate = PivotAggregate::Average;
    let data = pivot_on(&mut workbook, pivot);
    assert_eq!(data.values[0][..2], [Some(0.5), Some(1.5)]);
}

/// The sales pivot (Sum of Sales) with one value filter on `field`.
fn value_filtered(
    rows: Vec<u32>,
    columns: Vec<u32>,
    field: u32,
    condition: usual_sheets::PivotValueCondition,
) -> usual_sheets::PivotTable {
    usual_sheets::PivotTable {
        value_filters: vec![usual_sheets::PivotValueFilter {
            field,
            measure: 0,
            condition,
        }],
        ..sales_pivot(rows, columns, usual_sheets::PivotShowAs::Normal, None)
    }
}

#[test]
fn value_filters_leave_out_items_and_their_totals() {
    use usual_sheets::PivotValueCondition as C;

    let mut workbook = sales();
    // East 40, West 60, (blank) 5: Greater Than 10 leaves out (blank).
    let data = pivot_on(
        &mut workbook,
        value_filtered(vec![0], vec![], 0, C::Greater { value: 10.0 }),
    );
    assert_eq!(items(&data), ["East 0 40", "West 0 60"]);
    assert_eq!(data.grand_totals, [Some(100.0)]);

    for (condition, kept) in [
        (C::Equal { value: 40.0 }, vec!["East 0 40"]),
        (
            C::NotEqual { value: 40.0 },
            vec!["West 0 60", "(blank) 0 5"],
        ),
        (C::GreaterOrEqual { value: 60.0 }, vec!["West 0 60"]),
        (C::Less { value: 40.0 }, vec!["(blank) 0 5"]),
        (
            C::LessOrEqual { value: 40.0 },
            vec!["East 0 40", "(blank) 0 5"],
        ),
        // Its ends either way round, both kept.
        (
            C::Between {
                from: 60.0,
                to: 40.0,
            },
            vec!["East 0 40", "West 0 60"],
        ),
        (
            C::NotBetween {
                from: 5.0,
                to: 40.0,
            },
            vec!["West 0 60"],
        ),
    ] {
        let data = pivot_on(&mut workbook, value_filtered(vec![0], vec![], 0, condition));
        assert_eq!(items(&data), kept, "{condition:?}");
    }
}

#[test]
fn a_value_filter_on_an_inner_field_reads_each_outer_item_on_its_own() {
    use usual_sheets::{PivotTopBy, PivotValueCondition as C};

    let mut workbook = sales();
    // Reps over 15: Ann (10) goes from East, and the (blank) region, Dee's 5, goes entirely.
    let data = pivot_on(
        &mut workbook,
        value_filtered(vec![0, 1], vec![], 1, C::Greater { value: 15.0 }),
    );
    assert_eq!(
        items(&data),
        [
            "East 0 30 +",
            "Bob 1 30",
            "West 0 60 +",
            "Ann 1 40",
            "Cy 1 20"
        ]
    );
    assert_eq!(data.grand_totals, [Some(90.0)]);

    // Top 1 item: each region's largest rep.
    let top = C::Top {
        count: 1.0,
        by: PivotTopBy::Items,
        bottom: false,
    };
    let data = pivot_on(&mut workbook, value_filtered(vec![0, 1], vec![], 1, top));
    assert_eq!(
        items(&data),
        [
            "East 0 30 +",
            "Bob 1 30",
            "West 0 40 +",
            "Ann 1 40",
            "(blank) 0 5 +",
            "Dee 1 5"
        ]
    );
    // Bottom 1 item: the smallest.
    let bottom = C::Top {
        count: 1.0,
        by: PivotTopBy::Items,
        bottom: true,
    };
    let data = pivot_on(&mut workbook, value_filtered(vec![0, 1], vec![], 1, bottom));
    assert_eq!(data.grand_totals, [Some(35.0)]);
}

#[test]
fn top_10_by_percent_and_sum_keeps_items_until_they_reach_it() {
    use usual_sheets::{PivotTopBy, PivotValueCondition as C};

    let mut workbook = sales();
    let top = |count, by, bottom| C::Top { count, by, bottom };
    // Of 105, half is 52.5: West's 60 reaches it alone.
    let data = pivot_on(
        &mut workbook,
        value_filtered(vec![0], vec![], 0, top(50.0, PivotTopBy::Percent, false)),
    );
    assert_eq!(items(&data), ["West 0 60"]);
    // The smallest up to a sum of 40: 5, then 40.
    let data = pivot_on(
        &mut workbook,
        value_filtered(vec![0], vec![], 0, top(40.0, PivotTopBy::Sum, true)),
    );
    assert_eq!(items(&data), ["East 0 40", "(blank) 0 5"]);
}

#[test]
fn a_value_filter_on_a_column_field_leaves_out_its_columns() {
    use usual_sheets::PivotValueCondition as C;

    let mut workbook = sales();
    // By year: 2020 is 30, 2021 is 75; under 50 keeps 2020.
    let data = pivot_on(
        &mut workbook,
        value_filtered(vec![0], vec![3], 3, C::Less { value: 50.0 }),
    );
    assert_eq!(data.column_labels, [[usual_sheets::Value::Number(2020.0)]]);
    assert_eq!(data.grand_totals, [Some(30.0)]);
    assert_eq!(items(&data), ["East 0 10", "West 0 20"]);
}

#[test]
fn value_filters_are_refused_off_their_fields_twice_on_one_or_with_bad_numbers() {
    use usual_sheets::{PivotTopBy, PivotValueCondition as C, PivotValueFilter};

    let mut workbook = sales();
    let filter = |field, measure, condition| PivotValueFilter {
        field,
        measure,
        condition,
    };
    let over = C::Greater { value: 1.0 };
    let top = |count, by| C::Top {
        count,
        by,
        bottom: false,
    };
    for value_filters in [
        // Year is neither a row nor a column field.
        vec![filter(3, 0, over)],
        vec![filter(0, 0, over), filter(0, 0, over)],
        vec![filter(0, 1, over)],
        vec![filter(0, 0, C::Equal { value: f64::NAN })],
        vec![filter(0, 0, top(0.0, PivotTopBy::Items))],
        vec![filter(0, 0, top(150.0, PivotTopBy::Percent))],
    ] {
        let pivot = usual_sheets::PivotTable {
            value_filters: value_filters.clone(),
            ..sales_pivot(vec![0], vec![], usual_sheets::PivotShowAs::Normal, None)
        };
        assert!(
            workbook
                .apply(Op::SetPivotTable {
                    sheet: FIRST.into(),
                    pivot,
                })
                .is_err(),
            "{value_filters:?}"
        );
    }
}

#[test]
fn a_value_filter_goes_with_its_field_when_the_source_loses_it() {
    use usual_sheets::PivotValueCondition as C;

    let mut workbook = sales();
    pivot_on(
        &mut workbook,
        value_filtered(vec![0, 1], vec![], 1, C::Greater { value: 15.0 }),
    );
    // Deleting column B (Rep) takes the filter on it away; Region stays.
    workbook
        .apply(Op::DeleteColumns {
            sheet: FIRST.into(),
            start: 1,
            end: 1,
        })
        .unwrap();
    let pivot = &workbook.pivot_tables(FIRST).unwrap()[0];
    assert_eq!(pivot.rows, [0]);
    assert!(pivot.value_filters.is_empty());
}

#[test]
fn a_pivot_shows_outer_items_with_their_subtotals_and_blank_last() {
    use usual_sheets::PivotShowAs::Normal;

    let mut workbook = sales();
    let data = pivot_on(&mut workbook, sales_pivot(vec![0, 1], vec![], Normal, None));
    assert_eq!(
        items(&data),
        [
            "East 0 40 +",
            "Ann 1 10",
            "Bob 1 30",
            "West 0 60 +",
            "Ann 1 40",
            "Cy 1 20",
            "(blank) 0 5 +",
            "Dee 1 5",
        ]
    );
    // The leaves, in the same order.
    assert_eq!(data.row_labels.len(), 5);
    assert_eq!(data.row_labels[4], [usual_sheets::Value::Empty, t("Dee")]);
    assert_eq!(
        data.values,
        [
            [Some(10.0)],
            [Some(30.0)],
            [Some(40.0)],
            [Some(20.0)],
            [Some(5.0)]
        ]
    );
    assert_eq!(data.grand_totals, [Some(105.0)]);

    // Without row fields, no row items; columns put (blank) last too.
    let data = pivot_on(&mut workbook, sales_pivot(vec![], vec![0], Normal, None));
    assert!(data.row_items.is_empty());
    let regions: Vec<_> = data.column_labels.iter().map(|l| l[0].clone()).collect();
    assert_eq!(regions, [t("East"), t("West"), usual_sheets::Value::Empty]);
}

#[test]
fn a_pivot_sorts_its_rows_by_label_or_by_a_value() {
    use usual_sheets::{PivotShowAs::Normal, PivotSort};

    let mut workbook = sales();
    let by_label = PivotSort {
        measure: None,
        descending: true,
    };
    let data = pivot_on(
        &mut workbook,
        sales_pivot(vec![0, 1], vec![], Normal, Some(by_label)),
    );
    assert_eq!(
        items(&data),
        [
            "West 0 60 +",
            "Cy 1 20",
            "Ann 1 40",
            "East 0 40 +",
            "Bob 1 30",
            "Ann 1 10",
            "(blank) 0 5 +",
            "Dee 1 5",
        ]
    );
    let by_value = PivotSort {
        measure: Some(0),
        descending: true,
    };
    let data = pivot_on(
        &mut workbook,
        sales_pivot(vec![0, 1], vec![], Normal, Some(by_value)),
    );
    assert_eq!(
        items(&data),
        [
            "West 0 60 +",
            "Ann 1 40",
            "Cy 1 20",
            "East 0 40 +",
            "Bob 1 30",
            "Ann 1 10",
            "(blank) 0 5 +",
            "Dee 1 5",
        ]
    );
    assert_eq!(data.values[0], [Some(40.0)]);
    let ascending = PivotSort {
        measure: Some(0),
        descending: false,
    };
    let data = pivot_on(
        &mut workbook,
        sales_pivot(vec![0], vec![], Normal, Some(ascending)),
    );
    assert_eq!(items(&data), ["(blank) 0 5", "East 0 40", "West 0 60"]);

    // Deleting the sorted value's column takes the sort with it.
    workbook
        .apply(Op::DeleteColumns {
            sheet: FIRST.into(),
            start: 2,
            end: 2,
        })
        .unwrap();
    let pivot = &workbook.pivot_tables(FIRST).unwrap()[0];
    assert!(pivot.measures.is_empty() && pivot.sort.is_none());
}

fn close(got: &[Option<f64>], want: &[Option<f64>]) {
    assert_eq!(got.len(), want.len(), "{got:?} {want:?}");
    for (g, w) in got.iter().zip(want) {
        match (g, w) {
            (Some(g), Some(w)) => assert!((g - w).abs() < 1e-12, "{got:?} {want:?}"),
            _ => assert_eq!(g, w, "{got:?} {want:?}"),
        }
    }
}

#[test]
fn a_pivot_shows_values_as_fractions_of_its_totals() {
    use usual_sheets::PivotShowAs;

    let mut workbook = sales();
    let rows = || vec![0];
    let years = || vec![3];

    let data = pivot_on(
        &mut workbook,
        sales_pivot(rows(), years(), PivotShowAs::Normal, None),
    );
    close(&data.values[0], &[Some(10.0), Some(30.0)]);
    close(&data.values[2], &[None, Some(5.0)]);

    let data = pivot_on(
        &mut workbook,
        sales_pivot(rows(), years(), PivotShowAs::PercentOfGrandTotal, None),
    );
    close(&data.values[0], &[Some(10.0 / 105.0), Some(30.0 / 105.0)]);
    close(&data.row_totals[0], &[Some(40.0 / 105.0)]);
    close(&data.column_totals[1], &[Some(75.0 / 105.0)]);
    close(&data.grand_totals, &[Some(1.0)]);
    close(
        &data.row_items[1].values,
        &[Some(20.0 / 105.0), Some(40.0 / 105.0)],
    );

    let data = pivot_on(
        &mut workbook,
        sales_pivot(rows(), years(), PivotShowAs::PercentOfColumnTotal, None),
    );
    close(&data.values[0], &[Some(10.0 / 30.0), Some(30.0 / 75.0)]);
    close(&data.row_totals[0], &[Some(40.0 / 105.0)]);
    close(&data.column_totals[0], &[Some(1.0)]);
    close(&data.grand_totals, &[Some(1.0)]);

    let data = pivot_on(
        &mut workbook,
        sales_pivot(rows(), years(), PivotShowAs::PercentOfRowTotal, None),
    );
    close(&data.values[0], &[Some(0.25), Some(0.75)]);
    close(&data.values[2], &[None, Some(1.0)]);
    close(&data.row_totals[1], &[Some(1.0)]);
    close(&data.column_totals[0], &[Some(30.0 / 105.0)]);
    close(&data.row_items[0].totals, &[Some(1.0)]);
    close(&data.grand_totals, &[Some(1.0)]);
}

#[test]
fn a_value_field_keeps_its_custom_name_and_slicers_list_blank_last() {
    let mut workbook = sales();
    let mut pivot = sales_pivot(vec![0], vec![], usual_sheets::PivotShowAs::Normal, None);
    pivot.measures[0].name = Some("Total Sales".into());
    pivot_on(&mut workbook, pivot);
    assert_eq!(
        workbook.pivot_tables(FIRST).unwrap()[0].measures[0]
            .name
            .as_deref(),
        Some("Total Sales")
    );
    workbook
        .apply(Op::SetSlicer {
            sheet: FIRST.into(),
            slicer: usual_sheets::Slicer {
                timeline: None,
                id: "s".into(),
                pivots: vec!["p".into()],
                table: None,
                field: 0,
                selected: vec![],
                anchor: usual_sheets::ChartAnchor {
                    row: 10,
                    col: 10,
                    dx: 0,
                    dy: 0,
                },
                width: 100,
                height: 100,
            },
        })
        .unwrap();
    assert_eq!(
        workbook.slicer_values(FIRST, "s").unwrap(),
        [t("East"), t("West"), usual_sheets::Value::Empty]
    );
    let json = file::to_json(&workbook);
    assert!(json.contains("\"name\":\"Total Sales\""));
    assert_eq!(file::from_json(&json).unwrap(), workbook);
}

fn table_slicer(id: &str, field: u32, selected: Vec<usual_sheets::Value>) -> Op {
    Op::SetSlicer {
        sheet: FIRST.into(),
        slicer: usual_sheets::Slicer {
            timeline: None,
            id: id.into(),
            pivots: vec![],
            table: Some("t".into()),
            field,
            selected,
            anchor: usual_sheets::ChartAnchor {
                row: 0,
                col: 10,
                dx: 0,
                dy: 0,
            },
            width: 150,
            height: 200,
        },
    }
}

/// The sales in a table, "t", over A1:D6.
fn sales_table() -> Workbook {
    let mut workbook = sales();
    workbook
        .apply(Op::AddTable {
            sheet: FIRST.into(),
            id: "t".into(),
            range: range("A1:D6"),
            name: "Sales".into(),
            has_header: true,
        })
        .unwrap();
    workbook
}

#[test]
fn a_table_slicer_hides_the_rows_it_does_not_select_with_the_table_s_filter() {
    let mut workbook = sales_table();
    workbook.apply(table_slicer("s", 0, vec![])).unwrap();
    assert_eq!(
        workbook.slicer_values(FIRST, "s").unwrap(),
        [t("East"), t("West"), usual_sheets::Value::Empty]
    );
    assert!(workbook.filtered_rows(FIRST).unwrap().is_empty());

    workbook
        .apply(table_slicer("s", 0, vec![t("west")]))
        .unwrap();
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [1, 2, 4]);
    // The table's own filter hides 2020's rows too: a row shows when it meets both.
    workbook
        .apply(Op::SetFilter {
            sheet: FIRST.into(),
            range: Some(range("A1:D6")),
        })
        .unwrap();
    workbook
        .apply(Op::SetFilterCriteria {
            sheet: FIRST.into(),
            column: 3,
            criteria: Some(usual_sheets::FilterCriteria {
                hidden_values: vec!["2020".into()],
                ..usual_sheets::FilterCriteria::default()
            }),
        })
        .unwrap();
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [1, 2, 3, 4]);
    // An edit is seen at once.
    set(&mut workbook, "A2", "West");
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [1, 2, 3, 4]);
    set(&mut workbook, "D2", "2022");
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [2, 3, 4]);
    // Clearing the selection shows every row the filter does not hide.
    workbook.apply(table_slicer("s", 0, vec![])).unwrap();
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [3]);
    workbook
        .apply(table_slicer("s", 0, vec![usual_sheets::Value::Empty]))
        .unwrap();
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [1, 2, 3, 5]);
    workbook
        .apply(Op::RemoveSlicer {
            sheet: FIRST.into(),
            id: "s".into(),
        })
        .unwrap();
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [3]);
}

#[test]
fn a_table_slicer_is_refused_outside_its_table_and_goes_with_it() {
    let mut workbook = sales_table();
    let before = workbook.clone();
    assert!(matches!(
        workbook.apply(table_slicer("s", 4, vec![])),
        Err(Error::InvalidFormat(_))
    ));
    let mut both = table_slicer("s", 0, vec![]);
    if let Op::SetSlicer { slicer, .. } = &mut both {
        slicer.pivots = vec!["p".into()];
    }
    assert!(workbook.apply(both).is_err());
    assert_eq!(workbook, before);

    workbook
        .apply(table_slicer("year", 3, vec![n(2021.0)]))
        .unwrap();
    workbook.apply(table_slicer("rep", 1, vec![])).unwrap();
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [1, 3]);
    // Rows inserted above the table move it, and what the slicer hides with it.
    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 0,
            count: 1,
        })
        .unwrap();
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [2, 4]);
    // Deleting a column of the table: Year's slicer follows its column, Rep's goes with it.
    workbook
        .apply(Op::DeleteColumns {
            sheet: FIRST.into(),
            start: 1,
            end: 1,
        })
        .unwrap();
    let slicers = workbook.slicers(FIRST).unwrap();
    assert_eq!(slicers.len(), 1);
    assert_eq!((slicers[0].id.as_str(), slicers[0].field), ("year", 2));
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [2, 4]);

    let json = file::to_json(&workbook);
    assert!(json.contains("\"table\":\"t\""));
    assert_eq!(file::from_json(&json).unwrap(), workbook);

    workbook
        .apply(Op::RemoveTable {
            table: "t".into(),
            convert_references: None,
        })
        .unwrap();
    assert!(workbook.slicers(FIRST).unwrap().is_empty());
    assert!(workbook.filtered_rows(FIRST).unwrap().is_empty());
}

#[test]
fn drawing_names_and_picture_crops_survive_a_native_round_trip() {
    let mut workbook = pictured();
    let mut drawing = picture("named-picture");
    drawing.details.name = Some("  Budget image  ".into());
    drawing.details.crop = Some([10.0, 0.0, 20.0, 5.0]);
    workbook
        .apply(Op::SetDrawing {
            sheet: FIRST.into(),
            drawing,
        })
        .unwrap();
    let expected = workbook.drawings(FIRST).unwrap();
    assert_eq!(expected[0].details.name.as_deref(), Some("Budget image"));
    let reopened = file::from_json(&file::to_json(&workbook)).unwrap();
    assert_eq!(reopened.drawings(FIRST).unwrap(), expected);
    let mut bad = expected[0].clone();
    bad.details.crop = Some([60.0, 0.0, 40.0, 0.0]);
    assert!(
        workbook
            .apply(Op::SetDrawing {
                sheet: FIRST.into(),
                drawing: bad
            })
            .is_err()
    );
}

/// SHEETS-PIVOT-003. Timelines include dates added inside the active interval on refresh.
#[test]
fn pivot_design_and_timeline_reopen_and_filter_new_source_values() {
    use usual_sheets::{
        PivotDesign, PivotLayout, PivotShowAs, PivotSubtotals, Timeline, TimelinePeriod,
    };
    let mut workbook = sales();
    let mut pivot = sales_pivot(vec![0], vec![], PivotShowAs::Normal, None);
    pivot.name = Some("SalesReport".into());
    pivot.design = Some(PivotDesign {
        layout: Some(PivotLayout::Tabular),
        indent: Some(2),
        subtotals: Some(PivotSubtotals::Bottom),
        grand_rows: Some(false),
        banded_rows: Some(true),
        ..Default::default()
    });
    pivot_on(&mut workbook, pivot.clone());
    let mut slicer = table_slicer("timeline", 3, vec![]);
    if let Op::SetSlicer { slicer, .. } = &mut slicer {
        slicer.table = None;
        slicer.pivots = vec![pivot.id.clone()];
        slicer.timeline = Some(Timeline {
            period: TimelinePeriod::Days,
            days: Some([2020, 2020]),
        });
    }
    workbook.apply(slicer).unwrap();
    let mut reopened = file::from_json(&file::to_json(&workbook)).unwrap();
    assert_eq!(reopened.pivot_tables(FIRST).unwrap()[0], pivot);
    let data = reopened.pivot_data(FIRST, &pivot.id).unwrap();
    assert!(!data.source_rows.contains(&5));
    set(&mut reopened, "D6", "2020");
    let updated = reopened.pivot_data(FIRST, &pivot.id).unwrap();
    assert!(updated.source_rows.contains(&5));
}

/// SHEETS-DRAW-001.
#[test]
fn ink_strokes_validate_and_reopen_at_their_anchor() {
    let mut workbook = pictured();
    let mut drawing = picture("ink");
    let mut content = serde_json::json!({"type":"ink","tool":"highlighter","color":"#ffff00",
        "width":12,"points":[[0.1,0.5],[0.5,0.25],[0.9,0.5]]});
    drawing.content = serde_json::from_value(content.clone()).unwrap();
    drawing.rotation = 45.0;
    workbook
        .apply(Op::SetDrawing {
            sheet: FIRST.into(),
            drawing: drawing.clone(),
        })
        .unwrap();
    let reopened = file::from_json(&file::to_json(&workbook)).unwrap();
    assert_eq!(
        reopened.drawings(FIRST).unwrap(),
        workbook.drawings(FIRST).unwrap()
    );
    for invalid in [serde_json::json!([]), serde_json::json!([[1.2, 0.0]])] {
        content["points"] = invalid;
        drawing.content = serde_json::from_value(content.clone()).unwrap();
        assert!(
            workbook
                .apply(Op::SetDrawing {
                    sheet: FIRST.into(),
                    drawing: drawing.clone()
                })
                .is_err()
        );
    }
}

#[test]
fn a_pivot_orders_month_names_and_date_serials_on_both_axes() {
    use usual_sheets::{PivotShowAs, PivotSort};

    let mut workbook = book(&[
        ("A1", "Month"),
        ("B1", "Date"),
        ("C1", "Sales"),
        ("A2", "Dec"),
        ("B2", "12/1/2025"),
        ("C2", "5"),
        ("A3", "Feb"),
        ("B3", "2/1/2025"),
        ("C3", "0"),
        ("A4", "Jan"),
        ("B4", "1/1/2025"),
        ("C4", "10"),
    ]);
    let make = |rows, columns, sort| usual_sheets::PivotTable {
        source: usual_sheets::PivotSource::Range {
            sheet: FIRST.into(),
            range: range("A1:C4"),
        },
        ..sales_pivot(rows, columns, PivotShowAs::Normal, sort)
    };
    let data = pivot_on(&mut workbook, make(vec![0], vec![1], None));
    assert_eq!(
        data.row_labels,
        [vec![t("Jan")], vec![t("Feb")], vec![t("Dec")]]
    );
    assert_eq!(
        data.column_labels,
        [vec![n(45658.0)], vec![n(45689.0)], vec![n(45992.0)]]
    );
    assert_eq!(data.values[1], [None, Some(0.0), None]);
    let descending = PivotSort {
        measure: None,
        descending: true,
    };
    let data = pivot_on(&mut workbook, make(vec![1], vec![0], Some(descending)));
    assert_eq!(
        data.column_labels,
        [vec![t("Jan")], vec![t("Feb")], vec![t("Dec")]]
    );
    assert_eq!(
        data.row_labels,
        [vec![n(45992.0)], vec![n(45689.0)], vec![n(45658.0)]]
    );
}
