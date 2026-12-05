//! The Data tab's commands as Excel's: custom list sorts, Text to Columns' choices, the
//! outline's levels, validation that travels with copied cells, and Circle Invalid Data.

mod common;

use common::{FIRST, book, n, set, t, value};
use usual_sheets::{
    CellRef, ClipboardRange, DataAxis, DataSortKey, DataSortOptions, DataSortOrder, DataValidation,
    DateOrder, Op, OutlineGroup, Range, SplitColumnFormat, SplitDelimiter, SplitOptions,
    SplitQualifier, ValidationAlert, ValidationAlertStyle, ValidationBound, ValidationComparison,
    ValidationCriteria, ValidationOperator, Value, Workbook,
};

fn range(a1: &str) -> Range {
    let (from, to) = a1.split_once(':').unwrap_or((a1, a1));
    let a = CellRef::from_a1(from).unwrap();
    let b = CellRef::from_a1(to).unwrap();
    Range {
        start_row: a.row,
        start_col: a.col,
        end_row: b.row,
        end_col: b.col,
    }
}

fn column(workbook: &Workbook, a1: &str) -> Vec<Value> {
    let area = range(a1);
    (area.start_row..=area.end_row)
        .map(|row| {
            workbook
                .cell(FIRST, row, area.start_col)
                .unwrap()
                .map_or(Value::Empty, |cell| cell.value)
        })
        .collect()
}

fn texts(values: &[&str]) -> Vec<Value> {
    values
        .iter()
        .map(|v| if v.is_empty() { Value::Empty } else { t(v) })
        .collect()
}

fn sort_by_list(workbook: &mut Workbook, area: &str, list: &[&str], ascending: bool) {
    workbook
        .apply(Op::SortData {
            sheet: FIRST.into(),
            range: range(area),
            options: DataSortOptions {
                axis: DataAxis::Rows,
                keys: vec![DataSortKey {
                    index: range(area).start_col,
                    order: DataSortOrder::CustomList {
                        list: list.iter().map(|s| (*s).to_owned()).collect(),
                        ascending,
                    },
                }],
                has_header: false,
                case_sensitive: false,
            },
        })
        .unwrap();
}

const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

#[test]
fn a_custom_list_sorts_its_entries_in_its_order_then_the_rest_a_to_z() {
    let mut workbook = book(&[
        ("A1", "wed"),
        ("A2", "Zebra"),
        ("A3", "Mon"),
        ("A4", "apple"),
        ("A5", "Sat"),
        ("A7", "Sun"),
    ]);
    sort_by_list(&mut workbook, "A1:A7", &DAYS, true);
    assert_eq!(
        column(&workbook, "A1:A7"),
        texts(&["Sun", "Mon", "wed", "Sat", "apple", "Zebra", ""])
    );
    sort_by_list(&mut workbook, "A1:A7", &DAYS, false);
    assert_eq!(
        column(&workbook, "A1:A7"),
        texts(&["Sat", "wed", "Mon", "Sun", "apple", "Zebra", ""])
    );
}

#[test]
fn a_date_shown_as_a_month_name_sorts_by_that_name() {
    let mut workbook = book(&[("A1", "3/1/2027"), ("A2", "1/1/2026"), ("A3", "2/1/2027")]);
    workbook
        .apply(Op::SetFormat {
            sheet: FIRST.into(),
            range: range("A1:A3"),
            format: usual_sheets::FormatPatch {
                number_format: usual_sheets::Change::Set(usual_sheets::NumberFormat {
                    kind: usual_sheets::NumberFormatKind::Date,
                    pattern: Some("mmm".into()),
                }),
                ..Default::default()
            },
        })
        .unwrap();
    let months = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    sort_by_list(&mut workbook, "A1:A3", &months, false);
    let shown: Vec<_> = (0..3)
        .map(|row| workbook.cell(FIRST, row, 0).unwrap().unwrap().display)
        .collect();
    assert_eq!(shown, ["Mar", "Feb", "Jan"]);
}

fn split(
    workbook: &mut Workbook,
    area: &str,
    delimiters: Vec<SplitDelimiter>,
    options: SplitOptions,
) {
    workbook
        .apply(Op::SplitTextToColumns {
            sheet: FIRST.into(),
            range: range(area),
            delimiters,
            overwrite: true,
            options,
        })
        .unwrap();
}

#[test]
fn consecutive_delimiters_can_count_as_one() {
    let mut workbook = book(&[("A1", "a  b,,c")]);
    let preview = workbook
        .split_text_preview(
            FIRST,
            range("A1"),
            &[SplitDelimiter::Space, SplitDelimiter::Comma],
            &SplitOptions::default(),
        )
        .unwrap();
    assert_eq!(preview.writes.len(), 5);
    split(
        &mut workbook,
        "A1",
        vec![SplitDelimiter::Space, SplitDelimiter::Comma],
        SplitOptions {
            consecutive_as_one: true,
            ..SplitOptions::default()
        },
    );
    assert_eq!(value(&workbook, "A1"), t("a"));
    assert_eq!(value(&workbook, "B1"), t("b"));
    assert_eq!(value(&workbook, "C1"), t("c"));
}

#[test]
fn fixed_widths_cut_at_their_breaks_and_trim_the_padding() {
    let mut workbook = book(&[("A1", "Ann  0042NY"), ("A2", "Bo   7")]);
    split(
        &mut workbook,
        "A1:A2",
        vec![],
        SplitOptions {
            fixed_widths: Some(vec![5, 9]),
            ..SplitOptions::default()
        },
    );
    assert_eq!(value(&workbook, "A1"), t("Ann"));
    assert_eq!(value(&workbook, "B1"), n(42.0));
    assert_eq!(value(&workbook, "C1"), t("NY"));
    assert_eq!(value(&workbook, "A2"), t("Bo"));
    assert_eq!(value(&workbook, "B2"), n(7.0));
    assert_eq!(value(&workbook, "C2"), Value::Empty);
}

#[test]
fn columns_take_a_format_a_destination_and_can_be_skipped() {
    let mut workbook = book(&[("A1", "0042;31/12/2026;skip me;'x'"), ("D1", "kept")]);
    split(
        &mut workbook,
        "A1",
        vec![SplitDelimiter::Semicolon],
        SplitOptions {
            destination: Some(CellRef::from_a1("F3").unwrap()),
            qualifier: SplitQualifier::SingleQuote,
            columns: vec![
                SplitColumnFormat::Text,
                SplitColumnFormat::Date {
                    order: DateOrder::Dmy,
                },
                SplitColumnFormat::Skip,
            ],
            ..SplitOptions::default()
        },
    );
    // The source stays as it was: the result went to F3.
    assert_eq!(value(&workbook, "A1"), t("0042;31/12/2026;skip me;'x'"));
    assert_eq!(value(&workbook, "D1"), t("kept"));
    assert_eq!(value(&workbook, "F3"), t("0042"));
    let date = workbook.cell(FIRST, 2, 6).unwrap().unwrap();
    assert_eq!(date.value, n(46_387.0));
    assert_eq!(value(&workbook, "H3"), t("x"));
    assert_eq!(value(&workbook, "I3"), Value::Empty);
}

#[test]
fn a_destination_full_of_cells_is_a_conflict() {
    let workbook = book(&[("A1", "a,b"), ("C5", "taken")]);
    let preview = workbook
        .split_text_preview(
            FIRST,
            range("A1"),
            &[SplitDelimiter::Comma],
            &SplitOptions {
                destination: Some(CellRef::from_a1("B5").unwrap()),
                ..SplitOptions::default()
            },
        )
        .unwrap();
    assert_eq!(preview.conflict, Some(CellRef::from_a1("C5").unwrap()));
}

fn group(workbook: &mut Workbook, axis: DataAxis, start: u32, end: u32, id: &str) {
    workbook
        .apply(Op::GroupLines {
            sheet: FIRST.into(),
            axis,
            start,
            end,
            id: id.into(),
        })
        .unwrap();
}

fn ungroup(workbook: &mut Workbook, start: u32, end: u32, id: &str) {
    workbook
        .apply(Op::UngroupLines {
            sheet: FIRST.into(),
            axis: DataAxis::Rows,
            start,
            end,
            id: id.into(),
        })
        .unwrap();
}

fn groups(workbook: &Workbook) -> Vec<(String, u32, u32)> {
    let mut list: Vec<_> = workbook
        .outline_groups(FIRST)
        .unwrap()
        .iter()
        .map(|g| (g.id.clone(), g.start, g.end))
        .collect();
    list.sort_by_key(|(_, start, end)| (*start, std::cmp::Reverse(*end)));
    list
}

fn named(list: &[(&str, u32, u32)]) -> Vec<(String, u32, u32)> {
    list.iter()
        .map(|(id, s, e)| ((*id).to_owned(), *s, *e))
        .collect()
}

#[test]
fn groups_side_by_side_join_and_overlaps_nest_as_in_excel() {
    let mut workbook = Workbook::new();
    group(&mut workbook, DataAxis::Rows, 1, 2, "a");
    group(&mut workbook, DataAxis::Rows, 3, 4, "b");
    assert_eq!(groups(&workbook), named(&[("a", 1, 4)]));
    group(&mut workbook, DataAxis::Rows, 3, 6, "c");
    assert_eq!(groups(&workbook), named(&[("a", 1, 6), ("c", 3, 4)]));
    group(&mut workbook, DataAxis::Columns, 0, 1, "d");
    assert_eq!(workbook.outline_groups(FIRST).unwrap().len(), 3);
}

#[test]
fn ungrouping_part_of_a_group_splits_it() {
    let mut workbook = Workbook::new();
    group(&mut workbook, DataAxis::Rows, 1, 9, "a");
    ungroup(&mut workbook, 4, 5, "b");
    assert_eq!(groups(&workbook), named(&[("a", 1, 3), ("b", 6, 9)]));
    ungroup(&mut workbook, 0, 20, "c");
    assert!(groups(&workbook).is_empty());
}

#[test]
fn a_group_kept_whole_keeps_its_collapsed_state() {
    let mut workbook = Workbook::new();
    group(&mut workbook, DataAxis::Rows, 1, 3, "a");
    workbook
        .apply(Op::SetOutlineCollapsed {
            sheet: FIRST.into(),
            id: "a".into(),
            collapsed: true,
        })
        .unwrap();
    group(&mut workbook, DataAxis::Rows, 2, 2, "b");
    let list = workbook.outline_groups(FIRST).unwrap();
    assert!(list.iter().any(|g| g.id == "a" && g.collapsed));
    assert!(list.iter().any(|g| g.id == "b" && !g.collapsed));
    group(&mut workbook, DataAxis::Rows, 4, 5, "c");
    // Grown, it opens again.
    assert!(
        workbook
            .outline_groups(FIRST)
            .unwrap()
            .iter()
            .all(|g| !g.collapsed)
    );
}

#[test]
fn eight_levels_are_the_most() {
    let mut workbook = Workbook::new();
    for level in 0..8 {
        group(&mut workbook, DataAxis::Rows, 1, 10, &format!("g{level}"));
    }
    assert!(
        workbook
            .apply(Op::GroupLines {
                sheet: FIRST.into(),
                axis: DataAxis::Rows,
                start: 1,
                end: 10,
                id: "ninth".into(),
            })
            .is_err()
    );
    assert_eq!(workbook.outline_groups(FIRST).unwrap().len(), 8);
}

#[test]
fn clear_outline_takes_an_axis_or_both() {
    let mut workbook = Workbook::new();
    group(&mut workbook, DataAxis::Rows, 1, 3, "a");
    group(&mut workbook, DataAxis::Columns, 1, 3, "b");
    workbook
        .apply(Op::ClearOutline {
            sheet: FIRST.into(),
            axis: Some(DataAxis::Columns),
        })
        .unwrap();
    assert_eq!(groups(&workbook), named(&[("a", 1, 3)]));
    workbook
        .apply(Op::ClearOutline {
            sheet: FIRST.into(),
            axis: None,
        })
        .unwrap();
    assert!(groups(&workbook).is_empty());
}

#[test]
fn auto_outline_groups_what_summaries_add_up() {
    let mut workbook = book(&[
        ("B2", "1"),
        ("B3", "2"),
        ("B4", "=SUM(B2:B3)"),
        ("B5", "3"),
        ("B6", "4"),
        ("B7", "=SUM(B5:B6)"),
        ("B8", "=SUM(B2:B7)/2"),
        ("C2", "5"),
        ("D2", "=SUM(B2:C2)"),
    ]);
    workbook
        .apply(Op::AddOutlineGroup {
            sheet: FIRST.into(),
            group: OutlineGroup {
                id: "old".into(),
                axis: DataAxis::Rows,
                start: 20,
                end: 22,
                collapsed: false,
            },
        })
        .unwrap();
    workbook
        .apply(Op::AutoOutline {
            sheet: FIRST.into(),
            range: None,
            id: "auto".into(),
        })
        .unwrap();
    let list = workbook.outline_groups(FIRST).unwrap();
    let rows: Vec<_> = list
        .iter()
        .filter(|g| g.axis == DataAxis::Rows)
        .map(|g| (g.start, g.end))
        .collect();
    assert_eq!(rows, [(1, 6), (1, 2), (4, 5)]);
    let columns: Vec<_> = list
        .iter()
        .filter(|g| g.axis == DataAxis::Columns)
        .map(|g| (g.start, g.end))
        .collect();
    assert_eq!(columns, [(1, 2)]);
    let mut ids: Vec<_> = list.iter().map(|g| g.id.as_str()).collect();
    ids.sort_unstable();
    assert_eq!(ids, ["auto", "auto-2", "auto-3", "auto-4"]);
}

#[test]
fn auto_outline_needs_summary_formulas() {
    let mut workbook = book(&[("A1", "1"), ("A2", "=A1*2")]);
    assert!(
        workbook
            .apply(Op::AutoOutline {
                sheet: FIRST.into(),
                range: None,
                id: "auto".into(),
            })
            .is_err()
    );
}

fn whole_number_rule(low: &str) -> DataValidation {
    DataValidation {
        criteria: ValidationCriteria::WholeNumber {
            comparison: ValidationComparison {
                operator: ValidationOperator::GreaterOrEqual,
                first: ValidationBound::Formula {
                    formula: low.into(),
                },
                second: None,
            },
        },
        ignore_blank: true,
        in_cell_dropdown: true,
        input_message: None,
        error_alert: Some(ValidationAlert {
            style: ValidationAlertStyle::Blocking,
            message: None,
        }),
    }
}

/// A full paste, as the app makes one: the cells, then their validation.
fn paste(workbook: &mut Workbook, at: &str, source: ClipboardRange) {
    workbook
        .apply(Op::PasteValidations {
            sheet: FIRST.into(),
            at: CellRef::from_a1(at).unwrap(),
            source: source.range,
            validations: source.validations,
        })
        .unwrap();
}

#[test]
fn copied_cells_carry_their_validation_with_relative_references_moved() {
    let mut workbook = book(&[("A1", "10"), ("A2", "20"), ("C1", "5")]);
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("B1:B2"),
            rule: Some(whole_number_rule("=A1")),
        })
        .unwrap();
    let copied = workbook.copy_range(FIRST, range("B2")).unwrap();
    assert_eq!(copied.validations.len(), 1);
    paste(&mut workbook, "D4", copied);
    let rule = workbook
        .data_validation(FIRST, CellRef::from_a1("D4").unwrap())
        .unwrap()
        .unwrap();
    assert_eq!(rule, whole_number_rule("=C4"));
    // A paste of cells without rules takes the target's away.
    let plain = workbook.copy_range(FIRST, range("C1")).unwrap();
    paste(&mut workbook, "B1", plain);
    assert!(
        workbook
            .data_validation(FIRST, CellRef::from_a1("B1").unwrap())
            .unwrap()
            .is_none()
    );
    assert!(
        workbook
            .data_validation(FIRST, CellRef::from_a1("B2").unwrap())
            .unwrap()
            .is_some()
    );
}

#[test]
fn inserted_copied_cells_and_a_paste_with_widths_bring_their_validation() {
    let mut workbook = book(&[("A1", "1")]);
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("A1"),
            rule: Some(whole_number_rule("=B1")),
        })
        .unwrap();
    let copied = workbook.copy_range(FIRST, range("A1")).unwrap();
    workbook
        .apply(Op::InsertCopiedCells {
            sheet: FIRST.into(),
            at: CellRef::from_a1("C3").unwrap(),
            source: copied.clone(),
            shift: usual_sheets::InsertShift::Down,
        })
        .unwrap();
    workbook
        .apply(Op::PasteRange {
            sheet: FIRST.into(),
            at: CellRef::from_a1("E5").unwrap(),
            source: copied,
            mode: usual_sheets::PasteMode::WithSourceWidths,
        })
        .unwrap();
    for (at, low) in [("C3", "=D3"), ("E5", "=F5")] {
        let rule = workbook
            .data_validation(FIRST, CellRef::from_a1(at).unwrap())
            .unwrap();
        assert_eq!(rule, Some(whole_number_rule(low)), "{at}");
    }
}

#[test]
fn pasting_formulas_leaves_validation_alone() {
    let mut workbook = book(&[("A1", "=1")]);
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("C1"),
            rule: Some(whole_number_rule("=0")),
        })
        .unwrap();
    let copied = workbook.copy_range(FIRST, range("A1")).unwrap();
    workbook
        .apply(Op::PasteRange {
            sheet: FIRST.into(),
            at: CellRef::from_a1("C1").unwrap(),
            source: copied,
            mode: usual_sheets::PasteMode::Formulas,
        })
        .unwrap();
    assert!(
        workbook
            .data_validation(FIRST, CellRef::from_a1("C1").unwrap())
            .unwrap()
            .is_some()
    );
}

#[test]
fn invalid_cells_are_those_that_fail_their_rule() {
    let mut workbook = book(&[("A1", "5"), ("A2", "-1"), ("A4", "x"), ("B1", "-3")]);
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("A1:A5"),
            rule: Some(whole_number_rule("=0")),
        })
        .unwrap();
    let mut strict = whole_number_rule("=0");
    strict.ignore_blank = false;
    workbook
        .apply(Op::SetDataValidation {
            sheet: FIRST.into(),
            range: range("B1:B2"),
            rule: Some(strict),
        })
        .unwrap();
    let found = workbook.invalid_cells(FIRST, range("A1:C9")).unwrap();
    let names: Vec<_> = found.iter().map(|at| at.to_a1()).collect();
    assert_eq!(names, ["B1", "A2", "B2", "A4"]);
    set(&mut workbook, "A2", "3");
    assert_eq!(workbook.invalid_cells(FIRST, range("A2")).unwrap(), []);
}
