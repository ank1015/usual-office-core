//! The date and time functions, as Google Sheets computes them, and the clock volatile
//! functions read.

mod common;

use common::*;
use usual_sheets::{Clock, Value, Workbook};

#[test]
fn dates_and_times_from_parts() {
    each(&[
        ("=DATE(2020, 1, 2)", n(43832.0)),
        // A year before 1900 is counted from 1900, as in Sheets.
        ("=DATE(1899, 12, 30)", n(693_961.0)),
        ("=DATE(1900, 1, 1)", n(2.0)),
        ("=DATE(2020, 13, 1)", n(44197.0)),
        ("=DATE(2020, 0, 1)", n(43800.0)),
        ("=DATE(2020, 3, 0)", n(43890.0)),
        ("=DATE(2020, 1, -1)", n(43829.0)),
        ("=DATE(120, 1, 2)", n(43832.0)),
        ("=DATE(2020.9, 1.9, 2.9)", n(43832.0)),
        ("=DATE(-1, 1, 1)", NUM),
        ("=DATE(10000, 1, 1)", NUM),
        ("=DATE(1900, 1, -2)", NUM),
        ("=DATE(1900, 1, -1)", n(0.0)),
        ("=TIME(12, 0, 0)", n(0.5)),
        ("=TIME(25, 0, 0)", n(1.0 / 24.0)),
        ("=TIME(0, 90, 0)", n(0.0625)),
        ("=TIME(0, 0, -1)", NUM),
        ("=TIME(1, -30, 0)", n(1.0 / 48.0)),
    ]);
}

#[test]
fn parts_of_dates_and_times() {
    // 43832.75 is 2020-01-02 at 18:00.
    let inputs = [("A1", "43832.75"), ("A2", "=1/86400*3725.4")];
    each_with(
        &inputs,
        &[
            ("=YEAR(A1)", n(2020.0)),
            ("=MONTH(A1)", n(1.0)),
            ("=DAY(A1)", n(2.0)),
            ("=HOUR(A1)", n(18.0)),
            ("=MINUTE(A1)", n(0.0)),
            ("=YEAR(\"2021-03-04\")", n(2021.0)),
            ("=MONTH(\"Mar 4, 2021\")", n(3.0)),
            ("=DAY(\"4 March 2021\")", n(4.0)),
            ("=HOUR(A2)", n(1.0)),
            ("=MINUTE(A2)", n(2.0)),
            ("=SECOND(A2)", n(5.0)),
            ("=HOUR(\"3:30 PM\")", n(15.0)),
            ("=SECOND(0.99999999)", n(0.0)),
            ("=YEAR(-1)", NUM),
            ("=YEAR(\"soon\")", VALUE),
            ("=YEAR(0)", n(1899.0)),
        ],
    );
}

#[test]
fn days_of_the_week_and_weeks_of_the_year() {
    // 2020-01-02 was a Thursday; 2021-01-01 a Friday.
    each(&[
        ("=WEEKDAY(DATE(2020,1,2))", n(5.0)),
        ("=WEEKDAY(DATE(2020,1,2), 2)", n(4.0)),
        ("=WEEKDAY(DATE(2020,1,2), 3)", n(3.0)),
        ("=WEEKDAY(DATE(2020,1,5), 1)", n(1.0)),
        ("=WEEKDAY(DATE(2020,1,5), 2)", n(7.0)),
        ("=WEEKDAY(DATE(2020,1,2), 11)", n(4.0)),
        ("=WEEKDAY(DATE(2020,1,2), 14)", n(1.0)),
        ("=WEEKDAY(DATE(2020,1,2), 17)", n(5.0)),
        ("=WEEKDAY(DATE(2020,1,2), 4)", NUM),
        ("=WEEKNUM(DATE(2020,1,1))", n(1.0)),
        ("=WEEKNUM(DATE(2020,1,5))", n(2.0)),
        ("=WEEKNUM(DATE(2020,1,5), 2)", n(1.0)),
        ("=WEEKNUM(DATE(2020,1,6), 2)", n(2.0)),
        ("=WEEKNUM(DATE(2020,12,31))", n(53.0)),
        ("=WEEKNUM(DATE(2021,1,1), 21)", n(53.0)),
        ("=WEEKNUM(DATE(2021,1,4), 21)", n(1.0)),
        ("=WEEKNUM(DATE(2020,12,31), 21)", n(53.0)),
        ("=WEEKNUM(DATE(2020,1,1), 3)", NUM),
    ]);
}

#[test]
fn moving_by_months() {
    each(&[
        ("=EDATE(DATE(2020,1,31), 1)", n(43890.0)),
        ("=EDATE(DATE(2020,3,15), -2)", n(43845.0)),
        ("=EDATE(DATE(2020,1,15), 12)", n(44211.0)),
        ("=EOMONTH(DATE(2020,1,15), 0)", n(43861.0)),
        ("=EOMONTH(DATE(2020,1,15), 1)", n(43890.0)),
        ("=EOMONTH(DATE(2020,1,15), -1)", n(43830.0)),
        ("=EOMONTH(\"2021-02-10\", 0)", n(44255.0)),
        ("=EDATE(-1, 1)", NUM),
    ]);
}

#[test]
fn differences_between_dates() {
    each(&[
        ("=DATEDIF(DATE(2020,1,15), DATE(2021,3,10), \"Y\")", n(1.0)),
        ("=DATEDIF(DATE(2020,1,15), DATE(2021,3,10), \"M\")", n(13.0)),
        (
            "=DATEDIF(DATE(2020,1,15), DATE(2021,3,10), \"D\")",
            n(420.0),
        ),
        ("=DATEDIF(DATE(2020,1,15), DATE(2021,3,10), \"YM\")", n(1.0)),
        (
            "=DATEDIF(DATE(2020,1,15), DATE(2021,3,10), \"MD\")",
            n(23.0),
        ),
        (
            "=DATEDIF(DATE(2020,1,15), DATE(2021,3,10), \"YD\")",
            n(54.0),
        ),
        ("=DATEDIF(DATE(2020,1,15), DATE(2020,1,20), \"md\")", n(5.0)),
        ("=DATEDIF(DATE(2021,1,1), DATE(2020,1,1), \"D\")", NUM),
        ("=DATEDIF(DATE(2020,1,1), DATE(2021,1,1), \"W\")", NUM),
        ("=DAYS(DATE(2020,3,1), DATE(2020,2,1))", n(29.0)),
        ("=DAYS(\"2020-02-01\", \"2020-03-01\")", n(-29.0)),
        ("=DAYS(DATE(2020,3,1)+0.9, DATE(2020,2,1))", n(29.0)),
    ]);
}

#[test]
fn working_days() {
    // 2020-01-01 was a Wednesday.
    let inputs = [
        ("H1", "=DATE(2020,1,1)"),
        ("H2", "=DATE(2020,1,6)"),
        ("H3", "=DATE(2020,1,4)"),
    ];
    each_with(
        &inputs,
        &[
            ("=NETWORKDAYS(DATE(2020,1,1), DATE(2020,1,31))", n(23.0)),
            (
                "=NETWORKDAYS(DATE(2020,1,1), DATE(2020,1,31), H1:H3)",
                n(21.0),
            ),
            ("=NETWORKDAYS(DATE(2020,1,31), DATE(2020,1,1))", n(-23.0)),
            ("=NETWORKDAYS(DATE(2020,1,4), DATE(2020,1,5))", n(0.0)),
            ("=WORKDAY(DATE(2020,1,1), 3)", n(43836.0)),
            ("=WORKDAY(DATE(2020,1,1), 3, H2)", n(43837.0)),
            ("=WORKDAY(DATE(2020,1,6), -1)", n(43833.0)),
            ("=WORKDAY(DATE(2020,1,1), 0)", n(43831.0)),
        ],
    );
}

#[test]
fn reading_dates_and_times_from_text() {
    each(&[
        ("=DATEVALUE(\"1/2/2020\")", n(43832.0)),
        ("=DATEVALUE(\"2020-01-02\")", n(43832.0)),
        ("=DATEVALUE(\"2020/1/2\")", n(43832.0)),
        ("=DATEVALUE(\"Jan 2, 2020\")", n(43832.0)),
        ("=DATEVALUE(\"January 2 2020\")", n(43832.0)),
        ("=DATEVALUE(\"2 Jan 2020\")", n(43832.0)),
        ("=DATEVALUE(\"1/2/20\")", n(43832.0)),
        ("=DATEVALUE(\"1/2/99\")", n(36162.0)),
        ("=DATEVALUE(\"1/2/2020 18:00\")", n(43832.0)),
        ("=DATEVALUE(\"2/30/2020\")", VALUE),
        ("=DATEVALUE(\"soon\")", VALUE),
        ("=DATEVALUE(43832)", VALUE),
        ("=TIMEVALUE(\"18:00\")", n(0.75)),
        ("=TIMEVALUE(\"6:00 PM\")", n(0.75)),
        ("=TIMEVALUE(\"12:00 AM\")", n(0.0)),
        (
            "=TIMEVALUE(\"1/2/2020 6:00:30 am\")",
            n((6.0 * 3600.0 + 30.0) / 86400.0),
        ),
        ("=TIMEVALUE(\"25:61\")", VALUE),
        ("=TIMEVALUE(\"13:00 PM\")", VALUE),
    ]);
}

#[test]
fn today_and_now_read_the_clock_the_app_gives() {
    let mut workbook = book(&[("A1", "=TODAY()"), ("A2", "=NOW()"), ("A3", "=A1+1")]);
    // With no clock given, the time is day 0.
    assert_eq!(value(&workbook, "A1"), n(0.0));
    workbook.set_clock(clock(2020, 1, 2, 18, 0));
    assert_eq!(value(&workbook, "A1"), n(43832.0));
    assert_eq!(value(&workbook, "A2"), n(43832.75));
    assert_eq!(value(&workbook, "A3"), n(43833.0));
    // The local time is the UTC time with the offset added.
    workbook.set_clock(Clock {
        utc_offset_minutes: 360.0,
        ..clock(2020, 1, 2, 18, 0)
    });
    assert_eq!(value(&workbook, "A1"), n(43833.0));
    assert_eq!(value(&workbook, "A2"), n(43833.0));
}

#[test]
fn an_operation_applied_at_a_time_works_out_with_it() {
    let mut workbook = book(&[("A1", "=TODAY()")]);
    workbook
        .apply_at(
            usual_sheets::Op::SetCell {
                sheet: FIRST.into(),
                row: 0,
                col: 1,
                input: "x".into(),
            },
            clock(2020, 1, 2, 18, 0),
        )
        .unwrap();
    assert_eq!(value(&workbook, "A1"), n(43832.0));
    // Refused, it leaves the clock as it was.
    let before = workbook.clone();
    let refused = workbook.apply_at(
        usual_sheets::Op::SetCell {
            sheet: "nope".into(),
            row: 0,
            col: 0,
            input: "x".into(),
        },
        clock(2021, 1, 2, 18, 0),
    );
    assert!(refused.is_err());
    assert_eq!(workbook, before);
}

#[test]
fn volatile_functions_change_on_every_edit() {
    let mut workbook = book(&[("A1", "=RAND()"), ("A2", "=A1*2")]);
    workbook.set_clock(clock(2024, 5, 6, 7, 8));
    let first = value(&workbook, "A1");
    set(&mut workbook, "B1", "unrelated");
    let second = value(&workbook, "A1");
    assert_ne!(first, second);
    // What depends on a volatile formula follows it.
    let Value::Number(x) = second else {
        panic!("RAND gave {second:?}")
    };
    assert_eq!(value(&workbook, "A2"), n(x * 2.0));
    // The same edits on the same clock give the same numbers: the engine has no randomness.
    let mut again = book(&[("A1", "=RAND()"), ("A2", "=A1*2")]);
    again.set_clock(clock(2024, 5, 6, 7, 8));
    set(&mut again, "B1", "unrelated");
    assert_eq!(value(&again, "A1"), second);
}

#[test]
fn a_date_typed_without_a_year_is_in_the_clocks_year() {
    let mut workbook = Workbook::new();
    workbook.set_clock(clock(2020, 6, 15, 12, 0));
    for (address, input) in [
        ("A1", "1/2"),
        ("A2", "Jan 2"),
        ("A3", "2-Jan"),
        ("A4", "2 Jan"),
    ] {
        set(&mut workbook, address, input);
        assert_eq!(value(&workbook, address), n(43832.0), "{input}");
    }
    set(&mut workbook, "A5", "2-Jan-2019");
    assert_eq!(value(&workbook, "A5"), n(43467.0));
    // The cell keeps the date: next year it is still 2 January 2020.
    workbook.set_clock(clock(2021, 6, 15, 12, 0));
    assert_eq!(value(&workbook, "A1"), n(43832.0));
    let shown = |w: &Workbook, row| w.cell(FIRST, row, 0).unwrap().unwrap();
    assert_eq!(shown(&workbook, 0).display, "2-Jan");
    assert_eq!(shown(&workbook, 0).input, "1/2/2020");
    assert_eq!(shown(&workbook, 1).display, "Jan 2");
    assert_eq!(shown(&workbook, 2).display, "2-Jan");
    assert_eq!(shown(&workbook, 4).display, "2-Jan-2019");
}

#[test]
fn text_read_as_a_date_without_a_year_is_in_the_clocks_year() {
    let mut workbook = Workbook::new();
    workbook.set_clock(clock(2020, 6, 15, 12, 0));
    for (address, formula) in [
        ("A1", "=DATEVALUE(\"1/2\")"),
        ("A2", "=DATEVALUE(\"Jan 2\")"),
        ("A3", "=\"1/2\"+0"),
        ("A4", "=DATEVALUE(\"2-Jan-2020\")"),
        ("A5", "=DATEVALUE(\"2-Jan\")"),
    ] {
        set(&mut workbook, address, formula);
        assert_eq!(value(&workbook, address), n(43832.0), "{formula}");
    }
    each(&[
        ("=DATEVALUE(\"Feb 30\")", VALUE),
        ("=DATEVALUE(\"2-Foo-2020\")", VALUE),
    ]);
}

#[test]
fn the_clock_moving_on_works_out_today_again_only_on_a_new_date() {
    let mut workbook = book(&[("A1", "=TODAY()"), ("A2", "=NOW()"), ("A3", "=RAND()")]);
    workbook.set_clock(clock(2020, 1, 2, 18, 0));
    let rand = value(&workbook, "A3");
    // A minute later, the same date: nothing is worked out, as Sheets recalculates on change.
    assert!(!workbook.tick(clock(2020, 1, 2, 18, 1)));
    assert_eq!(value(&workbook, "A2"), n(43832.75));
    assert_eq!(value(&workbook, "A3"), rand);
    // Past midnight: today is the next day.
    assert!(workbook.tick(clock(2020, 1, 3, 0, 1)));
    assert_eq!(value(&workbook, "A1"), n(43833.0));
    let Value::Number(now) = value(&workbook, "A2") else {
        panic!("NOW gives a number");
    };
    assert!((now - (43833.0 + 1.0 / 1440.0)).abs() < 1e-9);
    assert!(!workbook.tick(clock(2020, 1, 3, 0, 2)));
    // An edit works them out with its time, so a tick that day after has nothing to do.
    workbook
        .apply_at(
            usual_sheets::Op::SetCell {
                sheet: FIRST.into(),
                row: 0,
                col: 1,
                input: "x".into(),
            },
            clock(2020, 1, 4, 10, 0),
        )
        .unwrap();
    assert_eq!(value(&workbook, "A1"), n(43834.0));
    assert!(!workbook.tick(clock(2020, 1, 4, 10, 1)));
    // Without volatile formulas, a new date is still said: filters by date follow it.
    let mut plain = book(&[("A1", "1")]);
    plain.set_clock(clock(2020, 1, 2, 18, 0));
    assert!(!plain.tick(clock(2020, 1, 2, 23, 59)));
    assert!(plain.tick(clock(2020, 1, 3, 0, 0)));
}
