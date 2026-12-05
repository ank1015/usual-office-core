use usual_sheets::{
    Change, Clock, ColorFilter, ColorTarget, ColumnFilter, Condition, Condition as C, Filter,
    FilterCriteria, FormatPatch, InsertShift, NumberFormat, NumberFormatKind, Op, RelativeDate,
    Workbook,
};

use super::{SHEET, apply, filled, range, refused, round_trips, set};

/// Names, amounts and dates, under a header row.
fn fruit() -> Workbook {
    let mut workbook = filled(&[
        &["Name", "Amount", "Date"],
        &["apple", "10", "45000.5"],
        &["Banana", "25", "45001"],
        &["cherry", "", "45002"],
        &["apple pie", "40", "soon"],
    ]);
    apply(&mut workbook, filter_on(range(0, 0, 4, 2)));
    workbook
}

fn filter_on(range: usual_sheets::Range) -> Op {
    Op::SetFilter {
        sheet: SHEET.into(),
        range: Some(range),
    }
}

fn criteria(column: u32, criteria: FilterCriteria) -> Op {
    Op::SetFilterCriteria {
        sheet: SHEET.into(),
        column,
        criteria: Some(criteria),
    }
}

fn condition(column: u32, condition: Condition) -> Op {
    criteria(
        column,
        FilterCriteria {
            condition: Some(condition),
            ..FilterCriteria::default()
        },
    )
}

fn hiding(column: u32, values: &[&str]) -> Op {
    criteria(
        column,
        FilterCriteria {
            hidden_values: values.iter().map(|&v| v.into()).collect(),
            ..FilterCriteria::default()
        },
    )
}

fn hidden(workbook: &Workbook) -> Vec<u32> {
    workbook.filtered_rows(SHEET).unwrap()
}

#[test]
fn a_filter_by_values_hides_the_rows_with_those_values() {
    let mut workbook = fruit();
    assert!(hidden(&workbook).is_empty());
    apply(&mut workbook, hiding(0, &["apple", "cherry"]));
    assert_eq!(hidden(&workbook), [1, 3]);
    // Blanks are the empty value; numbers are compared as the filter lists them.
    apply(&mut workbook, hiding(0, &[]));
    apply(&mut workbook, hiding(1, &["", "40"]));
    assert_eq!(hidden(&workbook), [3, 4]);
    // The header row is never hidden.
    apply(&mut workbook, hiding(0, &["Name"]));
    assert_eq!(hidden(&workbook), [3, 4]);
}

#[test]
fn each_text_condition_hides_the_rows_that_do_not_meet_it() {
    use Condition as C;
    let text = |v: &str| v.to_owned();
    hides_as_said(vec![
        (
            0,
            C::TextContains {
                value: text("APPLE"),
            },
            vec![2, 3],
        ),
        (
            0,
            C::TextDoesNotContain {
                value: text("apple"),
            },
            vec![1, 4],
        ),
        (0, C::TextStartsWith { value: text("b") }, vec![1, 3, 4]),
        (0, C::TextEndsWith { value: text("PIE") }, vec![1, 2, 3]),
        (
            0,
            C::TextIsExactly {
                value: text("apple"),
            },
            vec![2, 3, 4],
        ),
        (
            0,
            C::TextIsExactly {
                value: text("Apple"),
            },
            vec![1, 2, 3, 4],
        ),
        (1, C::TextContains { value: text("0") }, vec![2, 3]),
        (1, C::IsEmpty, vec![1, 2, 4]),
        (1, C::IsNotEmpty, vec![3]),
    ]);
}

#[test]
fn each_number_date_and_formula_condition_hides_the_rows_that_do_not_meet_it() {
    use Condition as C;
    let text = |v: &str| v.to_owned();
    hides_as_said(vec![
        (1, C::GreaterThan { value: 20.0 }, vec![1, 3]),
        (1, C::GreaterThanOrEqualTo { value: 25.0 }, vec![1, 3]),
        (1, C::LessThan { value: 25.0 }, vec![2, 3, 4]),
        (1, C::LessThanOrEqualTo { value: 25.0 }, vec![3, 4]),
        (1, C::EqualTo { value: 25.0 }, vec![1, 3, 4]),
        (1, C::NotEqualTo { value: 25.0 }, vec![2]),
        (
            1,
            C::Between {
                low: 30.0,
                high: 10.0,
            },
            vec![3, 4],
        ),
        (
            1,
            C::NotBetween {
                low: 10.0,
                high: 30.0,
            },
            vec![1, 2, 3],
        ),
        (2, C::DateIs { date: 45000.0 }, vec![2, 3, 4]),
        (2, C::DateIsBefore { date: 45001.0 }, vec![2, 3, 4]),
        (2, C::DateIsAfter { date: 45001.0 }, vec![1, 2, 4]),
        // Written for the first row below the header (row 2): it moves down row by row.
        (
            1,
            C::CustomFormula {
                formula: text("=B2>20"),
            },
            vec![1, 3],
        ),
        (
            0,
            C::CustomFormula {
                formula: text("=$B$2<B2"),
            },
            vec![1, 3],
        ),
        (
            0,
            C::CustomFormula {
                formula: text("=LEN(A2)"),
            },
            vec![],
        ),
        (
            0,
            C::CustomFormula {
                formula: text("=A2"),
            },
            vec![1, 2, 3, 4],
        ),
        (
            0,
            C::CustomFormula {
                formula: text("=1/0"),
            },
            vec![1, 2, 3, 4],
        ),
    ]);
}

/// The clock at 9:00 on a day (as a day number), UTC.
fn morning_of(day: f64) -> Clock {
    Clock {
        unix_ms: (day - 25_569.0) * 86_400_000.0 + 9.0 * 3_600_000.0,
        utc_offset_minutes: 0.0,
    }
}

#[test]
fn date_conditions_relative_to_today_follow_the_clock() {
    use RelativeDate as R;
    // Today is 15 March 2023, day 45000.
    let days = [
        "45000.75", // 1: today, in the evening
        "45001",    // 2: tomorrow
        "44999",    // 3: yesterday
        "44993",    // 4: a week ago
        "44992",    // 5: a week and a day ago
        "44972",    // 6: a month ago, 15 February
        "44971",    // 7
        "44635",    // 8: a year ago
        "44634",    // 9
        "soon",     // 10
    ];
    let mut rows: Vec<&[&str]> = vec![&["Date"]];
    let cells: Vec<[&str; 1]> = days.iter().map(|d| [*d]).collect();
    rows.extend(cells.iter().map(|c| &c[..]));
    let mut table = filled(&rows);
    table.set_clock(morning_of(45000.0));
    apply(&mut table, filter_on(range(0, 0, 10, 0)));
    for (condition, shown) in [
        (C::DateIsRelative { date: R::Today }, vec![1]),
        (C::DateIsRelative { date: R::Tomorrow }, vec![2]),
        (C::DateIsRelative { date: R::Yesterday }, vec![3]),
        (C::DateIsRelative { date: R::PastWeek }, vec![1, 3, 4]),
        (
            C::DateIsRelative { date: R::PastMonth },
            vec![1, 3, 4, 5, 6],
        ),
        (
            C::DateIsRelative { date: R::PastYear },
            vec![1, 3, 4, 5, 6, 7, 8],
        ),
        (
            C::DateIsBeforeRelative { date: R::Today },
            vec![3, 4, 5, 6, 7, 8, 9],
        ),
        (
            C::DateIsBeforeRelative { date: R::PastWeek },
            vec![5, 6, 7, 8, 9],
        ),
        (C::DateIsBeforeRelative { date: R::PastYear }, vec![9]),
        (C::DateIsAfterRelative { date: R::Yesterday }, vec![1, 2]),
        (
            C::DateIsAfterRelative { date: R::PastMonth },
            vec![1, 2, 3, 4, 5],
        ),
        (C::DateIsAfterRelative { date: R::Today }, vec![2]),
    ] {
        let mut workbook = table.clone();
        apply(&mut workbook, self::condition(0, condition.clone()));
        let hides: Vec<u32> = (1..=10).filter(|r| !shown.contains(r)).collect();
        assert_eq!(hidden(&workbook), hides, "{condition:?}");
    }
    // The next day, today is what was tomorrow.
    let mut workbook = table.clone();
    apply(
        &mut workbook,
        condition(0, C::DateIsRelative { date: R::Today }),
    );
    assert!(workbook.tick(morning_of(45001.0)));
    assert_eq!(hidden(&workbook), [1, 3, 4, 5, 6, 7, 8, 9, 10]);
    round_trips(&workbook);
    // In Sheets' terms, as JSON.
    let op: Op = serde_json::from_str(
        r#"{"type":"setFilterCriteria","sheet":"sheet-1","column":0,
            "criteria":{"condition":{"type":"dateIsBeforeRelative","date":"pastWeek"}}}"#,
    )
    .unwrap();
    apply(&mut workbook, op);
    // A week before the 16th is the 9th: rows 4 and 5 are before it.
    assert_eq!(hidden(&workbook), [1, 2, 3, 10]);
}

/// Each condition, on its column of `fruit`, hides the rows given.
fn hides_as_said(cases: Vec<(u32, Condition, Vec<u32>)>) {
    for (column, condition, rows) in cases {
        let mut workbook = fruit();
        apply(&mut workbook, self::condition(column, condition.clone()));
        assert_eq!(hidden(&workbook), rows, "{condition:?}");
    }
}

#[test]
fn a_filter_by_colour_shows_the_rows_whose_cell_has_it() {
    let mut workbook = fruit();
    apply(
        &mut workbook,
        Op::SetFormat {
            sheet: SHEET.into(),
            range: range(2, 0, 3, 0),
            format: FormatPatch {
                fill_color: Change::Set("#FF0000".into()),
                text_color: Change::Set("#00ff00".into()),
                ..FormatPatch::default()
            },
        },
    );
    let by = |target, color: &str| {
        criteria(
            0,
            FilterCriteria {
                color: Some(ColorFilter {
                    target,
                    color: color.into(),
                }),
                ..FilterCriteria::default()
            },
        )
    };
    apply(&mut workbook, by(ColorTarget::Fill, "#ff0000"));
    assert_eq!(hidden(&workbook), [1, 4]);
    apply(&mut workbook, by(ColorTarget::Fill, "#FFFFFF"));
    assert_eq!(hidden(&workbook), [2, 3]);
    apply(&mut workbook, by(ColorTarget::Text, "#000000"));
    assert_eq!(hidden(&workbook), [2, 3]);
    apply(&mut workbook, by(ColorTarget::Text, "#00FF00"));
    assert_eq!(hidden(&workbook), [1, 4]);
}

#[test]
fn every_part_and_every_column_must_hold_for_a_row_to_show() {
    let mut workbook = fruit();
    apply(
        &mut workbook,
        criteria(
            0,
            FilterCriteria {
                hidden_values: vec!["Banana".into()],
                condition: Some(Condition::TextContains { value: "a".into() }),
                color: None,
            },
        ),
    );
    assert_eq!(hidden(&workbook), [2, 3]);
    apply(
        &mut workbook,
        condition(1, Condition::GreaterThan { value: 20.0 }),
    );
    assert_eq!(hidden(&workbook), [1, 2, 3]);
    assert_eq!(
        workbook.filter(SHEET).unwrap().unwrap().criteria.len(),
        2,
        "kept per column"
    );
}

#[test]
fn the_hidden_rows_follow_every_edit() {
    let mut workbook = fruit();
    apply(&mut workbook, set(SHEET, 1, 3, "=B2*2"));
    apply(&mut workbook, set(SHEET, 2, 3, "=B3*2"));
    apply(&mut workbook, filter_on(range(0, 0, 4, 3)));
    apply(
        &mut workbook,
        condition(3, Condition::GreaterThan { value: 30.0 }),
    );
    assert_eq!(hidden(&workbook), [1, 3, 4]);
    // Changing what a formula reads changes what the filter hides.
    apply(&mut workbook, set(SHEET, 1, 1, "100"));
    assert_eq!(hidden(&workbook), [3, 4]);
    apply(&mut workbook, set(SHEET, 2, 1, "1"));
    assert_eq!(hidden(&workbook), [2, 3, 4]);
}

#[test]
fn values_and_text_conditions_compare_the_text_cells_show_by_their_number_format() {
    // Typed so, the amounts get currency and the dates a date format.
    let mut workbook = filled(&[
        &["Amount", "Date"],
        &["$1,234.50", "1/2/2027"],
        &["$10", "1/3/2027"],
        &["0.5", "1/2/2027"],
    ]);
    apply(&mut workbook, filter_on(range(0, 0, 3, 1)));
    apply(&mut workbook, hiding(0, &["$1,234.50"]));
    assert_eq!(hidden(&workbook), [1]);
    // The plain value is not what the cell shows.
    apply(&mut workbook, hiding(0, &["1234.5"]));
    assert!(hidden(&workbook).is_empty());
    apply(&mut workbook, hiding(0, &[]));
    apply(&mut workbook, hiding(1, &["1/2/2027"]));
    assert_eq!(hidden(&workbook), [1, 3]);
    apply(&mut workbook, hiding(1, &[]));
    apply(
        &mut workbook,
        Op::SetFormat {
            sheet: SHEET.into(),
            range: range(3, 0, 3, 0),
            format: FormatPatch {
                number_format: Change::Set(NumberFormat {
                    kind: NumberFormatKind::Percent,
                    pattern: None,
                }),
                ..FormatPatch::default()
            },
        },
    );
    apply(
        &mut workbook,
        condition(0, Condition::TextContains { value: "%".into() }),
    );
    assert_eq!(hidden(&workbook), [1, 2]);
    apply(
        &mut workbook,
        condition(
            0,
            Condition::TextIsExactly {
                value: "$10.00".into(),
            },
        ),
    );
    assert_eq!(hidden(&workbook), [1, 3]);
    // Number conditions still compare the number.
    apply(
        &mut workbook,
        condition(0, Condition::GreaterThan { value: 100.0 }),
    );
    assert_eq!(hidden(&workbook), [2, 3]);
}

#[test]
fn filtered_rows_are_kept_apart_from_rows_hidden_by_hand() {
    let mut workbook = fruit();
    apply(
        &mut workbook,
        Op::HideRows {
            sheet: SHEET.into(),
            start: 2,
            end: 2,
        },
    );
    apply(&mut workbook, hiding(0, &["apple"]));
    assert_eq!(hidden(&workbook), [1]);
    let layout = workbook.layout(SHEET).unwrap();
    let by_hand: Vec<_> = layout.rows.iter().map(|r| r.row).collect();
    assert_eq!(by_hand, [2]);
    apply(&mut workbook, hiding(0, &["Banana"]));
    assert_eq!(hidden(&workbook), [2]);
}

#[test]
fn a_new_range_keeps_the_criteria_of_its_columns_and_null_takes_the_filter_off() {
    let mut workbook = fruit();
    apply(&mut workbook, hiding(0, &["apple"]));
    apply(&mut workbook, hiding(2, &["soon"]));
    apply(&mut workbook, filter_on(range(0, 0, 4, 1)));
    let filter = workbook.filter(SHEET).unwrap().unwrap();
    assert_eq!(filter.range, range(0, 0, 4, 1));
    assert_eq!(filter.criteria.len(), 1);
    assert_eq!(filter.criteria[0].column, 0);
    assert_eq!(hidden(&workbook), [1]);
    // No criteria, or empty ones, clear a column.
    apply(
        &mut workbook,
        Op::SetFilterCriteria {
            sheet: SHEET.into(),
            column: 0,
            criteria: None,
        },
    );
    assert!(hidden(&workbook).is_empty());
    apply(&mut workbook, criteria(1, FilterCriteria::default()));
    assert!(workbook.filter(SHEET).unwrap().unwrap().criteria.is_empty());
    apply(
        &mut workbook,
        Op::SetFilter {
            sheet: SHEET.into(),
            range: None,
        },
    );
    assert_eq!(workbook.filter(SHEET).unwrap(), None);
    assert!(hidden(&workbook).is_empty());
}

#[test]
fn filters_that_are_not_valid_are_refused() {
    let mut workbook = filled(&[&["a"]]);
    refused(&mut workbook, hiding(0, &["x"]), "no_filter");
    refused(
        &mut workbook,
        Op::SortFilter {
            sheet: SHEET.into(),
            column: 0,
            ascending: true,
        },
        "no_filter",
    );
    apply(&mut workbook, filter_on(range(0, 0, 9, 1)));
    for (op, code) in [
        (
            filter_on(range(0, 0, usual_sheets::MAX_ROWS, 0)),
            "out_of_bounds",
        ),
        (filter_on(range(5, 0, 4, 0)), "out_of_bounds"),
        (
            Op::SetFilter {
                sheet: "nope".into(),
                range: None,
            },
            "unknown_sheet",
        ),
        (hiding(2, &["x"]), "invalid_filter"),
        (
            condition(
                0,
                Condition::CustomFormula {
                    formula: "A1>2".into(),
                },
            ),
            "invalid_filter",
        ),
        (
            condition(
                0,
                Condition::CustomFormula {
                    formula: "=".into(),
                },
            ),
            "invalid_filter",
        ),
        (
            condition(0, Condition::GreaterThan { value: f64::NAN }),
            "invalid_filter",
        ),
        (
            condition(
                0,
                Condition::Between {
                    low: 1.0,
                    high: f64::INFINITY,
                },
            ),
            "invalid_filter",
        ),
        (
            condition(
                0,
                Condition::TextContains {
                    value: "x".repeat(usual_sheets::MAX_INPUT_LEN + 1),
                },
            ),
            "invalid_filter",
        ),
        (
            criteria(
                0,
                FilterCriteria {
                    color: Some(ColorFilter {
                        target: ColorTarget::Fill,
                        color: "red".into(),
                    }),
                    ..FilterCriteria::default()
                },
            ),
            "invalid_filter",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
}

#[test]
fn a_filter_and_its_criteria_move_with_rows_and_columns() {
    let mut workbook = fruit();
    apply(&mut workbook, hiding(1, &["10"]));
    apply(&mut workbook, hiding(2, &["soon"]));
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
            at: 1,
            count: 1,
        },
    );
    let filter = workbook.filter(SHEET).unwrap().unwrap();
    assert_eq!(filter.range, range(2, 0, 6, 3));
    let columns: Vec<_> = filter.criteria.iter().map(|c| c.column).collect();
    assert_eq!(columns, [2, 3]);
    assert_eq!(hidden(&workbook), [3, 6]);
    // A deleted column takes its criteria with it.
    apply(
        &mut workbook,
        Op::DeleteColumns {
            sheet: SHEET.into(),
            start: 2,
            end: 2,
        },
    );
    let filter = workbook.filter(SHEET).unwrap().unwrap();
    assert_eq!(filter.range, range(2, 0, 6, 2));
    assert_eq!(
        filter.criteria,
        [ColumnFilter {
            column: 2,
            criteria: FilterCriteria {
                hidden_values: vec!["soon".into()],
                ..FilterCriteria::default()
            }
        }]
    );
    // Cells inserted under part of it leave it as it is.
    apply(
        &mut workbook,
        Op::InsertCells {
            sheet: SHEET.into(),
            range: range(0, 1, 0, 1),
            shift: InsertShift::Down,
        },
    );
    assert_eq!(
        workbook.filter(SHEET).unwrap().unwrap().range,
        range(2, 0, 6, 2)
    );
    // Deleting all of its rows takes it off.
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 1,
            end: 8,
        },
    );
    assert_eq!(workbook.filter(SHEET).unwrap(), None);
}

#[test]
fn a_filter_is_kept_in_the_file_and_copied_with_its_sheet() {
    let mut workbook = fruit();
    apply(&mut workbook, hiding(0, &["apple", "Banana"]));
    apply(
        &mut workbook,
        condition(
            1,
            Condition::CustomFormula {
                formula: "=B2>1".into(),
            },
        ),
    );
    round_trips(&workbook);
    apply(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: SHEET.into(),
            id: "copy".into(),
        },
    );
    assert_eq!(
        workbook.filter("copy").unwrap(),
        workbook.filter(SHEET).unwrap()
    );
    assert_eq!(workbook.filtered_rows("copy").unwrap(), hidden(&workbook));
    round_trips(&workbook);
}

#[test]
fn criteria_cross_as_json_in_sheets_terms() {
    let op: Op = serde_json::from_str(
        r##"{"type":"setFilterCriteria","sheet":"sheet-1","column":1,"criteria":{
            "hiddenValues":["10"],
            "condition":{"type":"between","low":1,"high":30},
            "color":{"target":"fill","color":"#ffffff"}}}"##,
    )
    .unwrap();
    let mut workbook = fruit();
    apply(&mut workbook, op);
    assert_eq!(hidden(&workbook), [1, 3, 4]);
    let filter: Filter = workbook.filter(SHEET).unwrap().unwrap();
    let json = serde_json::to_value(&filter).unwrap();
    assert_eq!(
        json["criteria"][0]["criteria"]["condition"],
        serde_json::json!({"type": "between", "low": 1.0, "high": 30.0})
    );
    let empty: Op = serde_json::from_str(
        r#"{"type":"setFilterCriteria","sheet":"sheet-1","column":0,"criteria":{"condition":{"type":"isEmpty"}}}"#,
    )
    .unwrap();
    apply(&mut workbook, empty);
}
