//! Number formats: what values show, how typed inputs are read, and the toolbar's decimals.

use usual_sheets::numfmt::{self, Shown};
use usual_sheets::{
    Change, FormatPatch, FormulaError, NumberFormat, NumberFormatKind as K, Op, Range, Value,
    Workbook,
};

fn kind(kind: K) -> NumberFormat {
    NumberFormat {
        kind,
        pattern: None,
    }
}

fn custom(pattern: &str) -> NumberFormat {
    NumberFormat {
        kind: K::Custom,
        pattern: Some(pattern.into()),
    }
}

fn shown(n: f64, format: &NumberFormat) -> String {
    numfmt::format_number(n, Some(format)).text
}

fn by(pattern: &str, n: f64) -> String {
    shown(n, &custom(pattern))
}

/// 26 September 2008, 15:59:00.
const MOCK_MOMENT: f64 = 39_717.0 + (15.0 * 3600.0 + 59.0 * 60.0) / 86_400.0;

#[test]
fn each_kind_shows_as_the_more_formats_menu_says() {
    for (k, n, text) in [
        (K::Number, 1000.12, "1,000.12"),
        (K::Percent, 0.1012, "10.12%"),
        (K::Scientific, 1000.12, "1.00E+03"),
        (K::Accounting, -1000.12, " $ (1,000.12)"),
        (K::Financial, -1000.12, "(1,000.12)"),
        (K::Currency, 1000.12, "$1,000.12"),
        (K::CurrencyRounded, 1000.12, "$1,000"),
        (K::Date, MOCK_MOMENT, "9/26/2008"),
        (K::Time, MOCK_MOMENT, "3:59:00 PM"),
        (K::DateTime, MOCK_MOMENT, "9/26/2008 15:59:00"),
        (K::Duration, 1.0 + 60.0 / 86_400.0, "24:01:00"),
    ] {
        assert_eq!(shown(n, &kind(k)), text, "{k:?}");
    }
}

#[test]
fn kinds_of_more_numbers() {
    let number = kind(K::Number);
    assert_eq!(shown(0.0, &number), "0.00");
    assert_eq!(shown(-1234.567, &number), "-1,234.57");
    assert_eq!(shown(0.005, &number), "0.01");
    assert_eq!(shown(1_234_567_890.0, &number), "1,234,567,890.00");
    assert_eq!(shown(-0.001, &number), "-0.00");
    let currency = kind(K::Currency);
    assert_eq!(shown(-5.0, &currency), "-$5.00");
    assert_eq!(shown(0.0, &currency), "$0.00");
    assert_eq!(shown(1234.5, &kind(K::CurrencyRounded)), "$1,235");
    let accounting = kind(K::Accounting);
    assert_eq!(shown(1000.12, &accounting), " $ 1,000.12 ");
    assert_eq!(shown(0.0, &accounting), " $ -   ");
    assert_eq!(shown(5.0, &kind(K::Financial)), "5.00");
    assert_eq!(shown(1.0, &kind(K::Percent)), "100.00%");
    assert_eq!(shown(-0.5, &kind(K::Percent)), "-50.00%");
    let scientific = kind(K::Scientific);
    assert_eq!(shown(0.0, &scientific), "0.00E+00");
    assert_eq!(shown(0.000_123_4, &scientific), "1.23E-04");
    assert_eq!(shown(-98_765.0, &scientific), "-9.88E+04");
    assert_eq!(shown(9.999, &scientific), "1.00E+01");
    assert_eq!(shown(1e100, &scientific), "1.00E+100");
}

#[test]
fn the_automatic_and_plain_text_formats_show_numbers_as_they_are() {
    for format in [None, Some(kind(K::Automatic)), Some(kind(K::Text))] {
        assert_eq!(
            numfmt::format_number(1234.5, format.as_ref()).text,
            "1234.5"
        );
        assert_eq!(
            numfmt::format_number(1.0 / 3.0, format.as_ref()).text,
            "0.3333333333"
        );
        assert_eq!(numfmt::format_number(1e20, format.as_ref()).text, "1E+20");
    }
}

#[test]
fn digit_placeholders() {
    assert_eq!(by("0", 0.0), "0");
    assert_eq!(by("0", 2.5), "3");
    assert_eq!(by("0", -2.5), "-3");
    assert_eq!(by("#", 0.0), "");
    assert_eq!(by("#.##", 0.5), ".5");
    assert_eq!(by("0.##", 1.0), "1.");
    assert_eq!(by("0.##", 1.256), "1.26");
    assert_eq!(by("000", 7.0), "007");
    assert_eq!(by("00", 12_345.0), "12345");
    assert_eq!(by("#,##0", 1_234_567.0), "1,234,567");
    assert_eq!(by("#,##0", 123.0), "123");
    assert_eq!(by("0,000", 5.0), "0,005");
    assert_eq!(by("???.??", 1.5), "  1.5 ");
    assert_eq!(by("0.0??", 1.5), "1.5  ");
    assert_eq!(by("0.000", 2.0 / 3.0), "0.667");
    assert_eq!(by("0.00", 2.675), "2.68");
    assert_eq!(by("0.00", 1.005), "1.01");
    assert_eq!(by("000-00-0000", 123_456_789.0), "123-45-6789");
    assert_eq!(by("(000) 000-0000", 5_551_234_567.0), "(555) 123-4567");
}

#[test]
fn scaling_and_percent() {
    assert_eq!(by("#,##0,", 1_234_567.0), "1,235");
    assert_eq!(by("0.0,,", 1_234_567.0), "1.2");
    assert_eq!(by(r#"0.0,,"M""#, 25_000_000.0), "25.0M");
    assert_eq!(by("0%", 0.125), "13%");
    assert_eq!(by("0.0%", 0.125), "12.5%");
    assert_eq!(by("0%%", 0.01), "100%%");
}

#[test]
fn scientific_notation() {
    assert_eq!(by("0.00E+00", 12_345.0), "1.23E+04");
    assert_eq!(by("0.00E-00", 12_345.0), "1.23E04");
    assert_eq!(by("0.00E-00", 0.012_345), "1.23E-02");
    assert_eq!(by("0E+0", 12_345.0), "1E+4");
    assert_eq!(by("##0.0E+0", 12_345.0), "12.3E+3");
    assert_eq!(by("##0.0E+0", 1_234_567.0), "1.2E+6");
    assert_eq!(by("00.0E+0", 12_345.0), "12.3E+3");
    assert_eq!(by("0.0E+00", -0.5), "-5.0E-01");
}

#[test]
fn text_in_patterns() {
    assert_eq!(by(r##""$"#,##0.00"##, 1234.5), "$1,234.50");
    assert_eq!(by(r#"0" units""#, 3.0), "3 units");
    assert_eq!(by(r"0\k", 3.0), "3k");
    assert_eq!(by("$0.00", 3.0), "$3.00");
    assert_eq!(by("[$€]#,##0.00", 3.0), "€3.00");
    assert_eq!(by("[$€-407] 0", 3.0), "€ 3");
    assert_eq!(by("_(0_)", 3.0), " 3 ");
    assert_eq!(by("*-0", 3.0), "-3");
    assert_eq!(by("+0;-0;0", 3.0), "+3");
    assert_eq!(by(r#""total: "General"#, 2.5), "total: 2.5");
    assert_eq!(by("General", -1.0 / 3.0), "-0.3333333333");
}

#[test]
fn fractions() {
    for (pattern, n, text) in [
        // Excel's fraction with that many digits below: the last convergent of the continued
        // fraction that fits, in lowest terms (not the nearer 14/99 for pi in `??/??`).
        ("# ?/?", 1.25, "1 1/4"),
        ("# ?/?", 0.5, " 1/2"),
        ("# ?/?", -1.25, "-1 1/4"),
        ("# ?/?", 2.0 / 3.0, " 2/3"),
        ("# ?/?", 0.3333, " 1/3"),
        ("# ?/?", std::f64::consts::PI, "3 1/7"),
        ("# ??/??", std::f64::consts::PI, "3  1/7 "),
        ("# ??/??", 314_159.0 / 100_000.0, "3  1/7 "),
        ("# ?/?", 0.45, " 4/9"),
        ("# ???/???", std::f64::consts::PI, "3  16/113"),
        ("# ??/??", 0.25, "  1/4 "),
        // A whole number keeps the fraction's room, blank; zero shows its 0.
        ("# ?/?", 3.0, "3    "),
        ("# ?/?", 0.0, "0    "),
        // Nearer the next whole number than any fraction.
        ("# ?/?", 2.99, "3    "),
        // Without a whole part, the whole number is in the numerator.
        ("?/?", 1.25, "5/4"),
        ("??/??", std::f64::consts::PI, "22/7 "),
        ("?/?", 0.0, "0/1"),
        // A fixed denominator: rounded to it, not reduced.
        ("# ?/8", 1.3, "1 2/8"),
        ("# ??/16", 0.5, "  8/16"),
        ("?/4", 2.5, "10/4"),
        ("0 ?/2", 0.5, "0 1/2"),
        (r#"# ?/?" in""#, 1.5, "1 1/2 in"),
        ("#,##0 ?/?", 1234.5, "1,234 1/2"),
    ] {
        assert_eq!(by(pattern, n), text, "{pattern} of {n}");
    }
    // Typed as a whole number and a fraction, it is read as one.
    assert_eq!(typed("1 1/4"), Some((1.25, custom("# ?/?"))));
    assert_eq!(typed("-2 3/16"), Some((-2.1875, custom("# ??/??"))));
    assert_eq!(typed("0 1/2"), Some((0.5, custom("# ?/?"))));
    assert_eq!(typed("1 1/0"), None);
}

#[test]
fn a_fill_takes_up_the_cells_width() {
    let filled = |pattern: &str, n: f64| numfmt::format_number(n, Some(&custom(pattern))).fill;
    let fill = |before: &str, repeat: &str, after: &str| {
        Some(numfmt::Filled {
            before: before.into(),
            repeat: repeat.into(),
            after: after.into(),
        })
    };
    // Accounting: the $ at the left, the amount at the right.
    let accounting = numfmt::format_number(1234.5, Some(&kind(K::Accounting)));
    assert_eq!(accounting.text, " $ 1,234.50 ");
    assert_eq!(accounting.fill, fill(" $", " ", "1,234.50 "));
    let negative = numfmt::format_number(-5.0, Some(&kind(K::Accounting)));
    assert_eq!(negative.fill, fill(" $", " ", "(5.00)"));
    let zero = numfmt::format_number(0.0, Some(&kind(K::Accounting)));
    assert_eq!(zero.fill, fill(" $", " ", "-   "));
    assert_eq!(filled("*-0", 3.0), fill("", "-", "3"));
    assert_eq!(filled("0*.", 3.0), fill("3", ".", ""));
    // Text by the text section is filled too.
    let text = numfmt::display(&Value::Text("ab".into()), Some(&kind(K::Accounting)));
    assert_eq!(text.text, " ab ");
    assert_eq!(text.fill, None);
    assert_eq!(
        numfmt::display(&Value::Text("ab".into()), Some(&custom("0;0;0;@*."))).fill,
        fill("ab", ".", "")
    );
    assert_eq!(filled("0.00", 3.0), None);
}

#[test]
fn sections_for_positive_negative_zero_and_text() {
    let p = r#"0.00;(0.00);"zero";"text: "@"#;
    assert_eq!(by(p, 1.5), "1.50");
    assert_eq!(by(p, -1.5), "(1.50)");
    assert_eq!(by(p, 0.0), "zero");
    let f = custom(p);
    assert_eq!(
        numfmt::display(&Value::Text("hi".into()), Some(&f)).text,
        "text: hi"
    );
    // Two sections: the first is for zero too, the second has no minus sign of its own.
    assert_eq!(by("0;0", -4.0), "4");
    assert_eq!(by("0;0", 0.0), "0");
    // An empty section shows nothing.
    assert_eq!(by("0;;0", -4.0), "");
    // Without a text section, text is shown as it is.
    assert_eq!(
        numfmt::display(&Value::Text("hi".into()), Some(&custom("0.00"))).text,
        "hi"
    );
    assert_eq!(
        numfmt::display(&Value::Text("hi".into()), Some(&custom(r#"@" kg""#))).text,
        "hi kg"
    );
    // A pattern of only text shows numbers as the automatic format does.
    assert_eq!(by("@", 1.5), "1.5");
}

#[test]
fn colours_and_conditions() {
    let p = custom("[Blue]0;[Red]-0;[Green]0");
    let red = numfmt::format_number(-2.0, Some(&p));
    assert_eq!(
        red,
        Shown {
            text: "-2".into(),
            color: Some("#ff0000".into()),
            fill: None,
        }
    );
    assert_eq!(
        numfmt::format_number(2.0, Some(&p)).color.as_deref(),
        Some("#0000ff")
    );
    assert_eq!(
        numfmt::format_number(0.0, Some(&p)).color.as_deref(),
        Some("#00ff00")
    );
    assert_eq!(
        numfmt::format_number(0.0, Some(&custom("[color3]0")))
            .color
            .as_deref(),
        Some("#ff0000")
    );
    let conditional = r#"[>=1000]0,"k";[<0]"neg "0;0"#;
    assert_eq!(by(conditional, 25_000.0), "25k");
    assert_eq!(by(conditional, -5.0), "-neg 5");
    assert_eq!(by(conditional, 12.0), "12");
}

#[test]
fn dates_and_times() {
    let m = MOCK_MOMENT;
    assert_eq!(by("M/d/yyyy", m), "9/26/2008");
    assert_eq!(by("MM/dd/yy", m), "09/26/08");
    assert_eq!(by("yyyy-mm-dd", m), "2008-09-26");
    assert_eq!(by("d mmm yyyy", m), "26 Sep 2008");
    assert_eq!(by("dddd, mmmm d, yyyy", m), "Friday, September 26, 2008");
    assert_eq!(by("ddd mmmmm", m), "Fri S");
    assert_eq!(by("h:mm AM/PM", m), "3:59 PM");
    assert_eq!(by("hh:mm am/pm", m), "03:59 pm");
    assert_eq!(by("h:mm A/P", m), "3:59 P");
    assert_eq!(by("H:mm:ss", m), "15:59:00");
    assert_eq!(by("HH:mm", 0.25), "06:00");
    assert_eq!(by("h AM/PM", 0.0), "12 AM");
    assert_eq!(by("h AM/PM", 0.5), "12 PM");
    assert_eq!(by("mm:ss.00", 1.5 / 86_400.0), "00:01.50");
    assert_eq!(by("h:mm:ss.000", 0.5 + 0.1234 / 86_400.0), "12:00:00.123");
    assert_eq!(by("M/d/yyyy", 0.0), "12/30/1899");
    assert_eq!(by("M/d/yyyy", -1.0), "12/29/1899");
    assert_eq!(by("M/d/yyyy", 61.0), "3/1/1900");
    assert_eq!(by("M/d/yyyy", 45_351.0), "2/29/2024");
    assert_eq!(by(r#"yyyy"年"m"月"d"日""#, 45_351.0), "2024年2月29日");
    // Rounded to the second shown.
    assert_eq!(by("h:mm:ss", 0.999_999_9), "0:00:00");
    assert_eq!(by("M/d/yyyy h:mm:ss", 0.999_999_9), "12/31/1899 0:00:00");
    // A number past the calendar shows as a number.
    assert_eq!(by("M/d/yyyy", 1e12), "1000000000000");
}

#[test]
fn durations() {
    assert_eq!(by("[h]:mm:ss", 1.5), "36:00:00");
    assert_eq!(by("[h]:mm", 2.0 + 30.0 / 1440.0), "48:30");
    assert_eq!(by("[mm]:ss", 1.0 / 24.0), "60:00");
    assert_eq!(by("[s]", 1.0 / 1440.0), "60");
    assert_eq!(by("[h]:mm:ss", -0.5), "########");
    assert_eq!(by("[hh]:mm", 1.0 / 24.0), "01:00");
}

#[test]
fn what_cannot_be_read_shows_as_automatic() {
    for pattern in [r#""open"#, "[Purple]0", "0;0;0;0;0", r"0\"] {
        assert!(!numfmt::is_valid_pattern(pattern), "{pattern}");
        assert_eq!(by(pattern, 1.5), "1.5");
    }
    assert!(!numfmt::is_valid_pattern("  "));
    assert!(numfmt::is_valid_pattern("#,##0.00;[Red](#,##0.00)"));
    // Custom without a pattern (refused by the model, but shown sanely).
    assert_eq!(numfmt::format_number(2.0, Some(&kind(K::Custom))).text, "2");
}

#[test]
fn other_values_show_as_they_are() {
    let f = kind(K::Currency);
    let show = |v: Value| numfmt::display(&v, Some(&f)).text;
    assert_eq!(show(Value::Bool(true)), "TRUE");
    assert_eq!(show(Value::Bool(false)), "FALSE");
    assert_eq!(show(Value::Empty), "");
    assert_eq!(show(Value::Error(FormulaError::DivideByZero)), "#DIV/0!");
    assert_eq!(show(Value::Text("abc".into())), "abc");
}

/// The year a date typed without one is in, in these tests.
const THIS_YEAR: i32 = 2027;

fn typed(input: &str) -> Option<(f64, NumberFormat)> {
    numfmt::read_typed(input, THIS_YEAR).map(|t| (t.number, t.format))
}

fn with(kind: K, pattern: Option<&str>) -> NumberFormat {
    NumberFormat {
        kind,
        pattern: pattern.map(str::to_owned),
    }
}

#[test]
fn typed_numbers_are_read_as_sheets_reads_them() {
    for (input, number, format) in [
        ("$1,234.50", 1234.5, with(K::Currency, None)),
        ("$5", 5.0, with(K::CurrencyRounded, None)),
        ("-$5", -5.0, with(K::CurrencyRounded, None)),
        ("$-5.25", -5.25, with(K::Currency, None)),
        ("$ 12", 12.0, with(K::CurrencyRounded, None)),
        ("12%", 0.12, with(K::Percent, Some("0%"))),
        ("12.5%", 0.125, with(K::Percent, None)),
        ("-3 %", -0.03, with(K::Percent, Some("0%"))),
        ("1,234", 1234.0, with(K::Number, Some("#,##0"))),
        ("1,234,567.5", 1_234_567.5, with(K::Number, None)),
        ("-1,000", -1000.0, with(K::Number, Some("#,##0"))),
        ("1.5e3", 1500.0, with(K::Scientific, None)),
        ("2E-3", 0.002, with(K::Scientific, None)),
    ] {
        let (n, f) = typed(input).unwrap_or_else(|| panic!("{input} is a number"));
        assert!((n - number).abs() < 1e-12, "{input}: {n}");
        assert_eq!(f, format, "{input}");
    }
}

#[test]
fn typed_dates_and_times_are_read_as_sheets_reads_them() {
    let day = 46_389.0; // 2 January 2027
    let t1559 = (15.0 * 60.0 + 59.0) / 1440.0;
    for (input, number, format) in [
        ("1/2/2027", day, with(K::Date, None)),
        ("01/02/2027", day, with(K::Date, None)),
        ("1/2/27", day, with(K::Date, None)),
        ("1/2/99", 36_162.0, with(K::Date, None)),
        ("1-2-2027", day, with(K::Date, None)),
        ("2027-01-02", day, with(K::Date, Some("yyyy-mm-dd"))),
        ("2027/1/2", day, with(K::Date, None)),
        ("Jan 2, 2027", day, with(K::Date, Some("mmm d, yyyy"))),
        ("jan 2 2027", day, with(K::Date, Some("mmm d, yyyy"))),
        ("January 2, 2027", day, with(K::Date, Some("mmmm d, yyyy"))),
        ("2 Jan 2027", day, with(K::Date, Some("d mmm yyyy"))),
        ("3:59 PM", t1559, with(K::Time, Some("h:mm AM/PM"))),
        ("3:59pm", t1559, with(K::Time, Some("h:mm AM/PM"))),
        ("3:59:00 PM", t1559, with(K::Time, None)),
        ("12:00 AM", 0.0, with(K::Time, Some("h:mm AM/PM"))),
        (
            "12:30 PM",
            0.5 + 30.0 / 1440.0,
            with(K::Time, Some("h:mm AM/PM")),
        ),
        ("3 PM", 0.625, with(K::Time, Some("h:mm AM/PM"))),
        ("15:59", t1559, with(K::Time, Some("H:mm"))),
        ("15:59:00", t1559, with(K::Time, Some("H:mm:ss"))),
        ("36:00", 1.5, with(K::Duration, None)),
        ("1/2/2027 3:59 PM", day + t1559, with(K::DateTime, None)),
        ("2027-01-02 15:59", day + t1559, with(K::DateTime, None)),
        ("Jan 2, 2027 3:59 PM", day + t1559, with(K::DateTime, None)),
        // Without a year: this year's.
        ("1/2", day, with(K::Date, Some("d-mmm"))),
        ("01/02", day, with(K::Date, Some("d-mmm"))),
        ("1-2", day, with(K::Date, Some("d-mmm"))),
        ("Jan 2", day, with(K::Date, Some("mmm d"))),
        ("january 2", day, with(K::Date, Some("mmmm d"))),
        ("2 Jan", day, with(K::Date, Some("d mmm"))),
        ("2-Jan", day, with(K::Date, Some("d-mmm"))),
        ("Jan 2 3:59 PM", day + t1559, with(K::DateTime, None)),
        // Day, month name and year, with dashes.
        ("2-Jan-2027", day, with(K::Date, Some("d-mmm-yyyy"))),
        ("02-jan-27", day, with(K::Date, Some("d-mmm-yy"))),
        ("2-January-2027", day, with(K::Date, Some("d-mmmm-yyyy"))),
        ("2-Jan-2027 15:59", day + t1559, with(K::DateTime, None)),
    ] {
        let (n, f) = typed(input).unwrap_or_else(|| panic!("{input} is a date or time"));
        assert!((n - number).abs() < 1e-9, "{input}: {n}");
        assert_eq!(f, format, "{input}");
    }
}

#[test]
fn what_is_not_a_typed_number_stays_out() {
    for input in [
        "42",
        "-1.5",
        "1e3x",
        "abc",
        "$",
        "$$5",
        "$5%",
        "12,34",
        "1,2345",
        ",123",
        "1,234e5",
        "2/30/2027",
        "13/1/2027",
        "2/30",
        "13/1",
        "Feb 29",
        "30-Feb",
        "2-Foo-2027",
        "2-Jan-",
        "1/2/3/4",
        "2027-13-01",
        "25:61",
        "13:00 PM",
        "0:30 AM",
        "Pam",
        "Jan 32, 2027",
        "Foo 2, 2027",
        "1/2/2027 25:00",
        "1.2.3",
        "TRUE",
        "",
    ] {
        assert_eq!(typed(input), None, "{input}");
    }
}

const SHEET: &str = "sheet-1";

fn set(workbook: &mut Workbook, row: u32, col: u32, input: &str) {
    workbook
        .apply(Op::SetCell {
            sheet: SHEET.into(),
            row,
            col,
            input: input.into(),
        })
        .unwrap();
}

fn format_cell(workbook: &mut Workbook, row: u32, col: u32, format: NumberFormat) {
    workbook
        .apply(Op::SetFormat {
            sheet: SHEET.into(),
            range: Range {
                start_row: row,
                start_col: col,
                end_row: row,
                end_col: col,
            },
            format: FormatPatch {
                number_format: Change::Set(format),
                ..FormatPatch::default()
            },
        })
        .unwrap();
}

fn number_format(workbook: &Workbook, row: u32, col: u32) -> Option<NumberFormat> {
    workbook.format(SHEET, row, col).unwrap().number_format
}

/// The cell's formula-bar input, value and display.
fn cell(workbook: &Workbook, row: u32, col: u32) -> (String, Value, String) {
    let c = workbook.cell(SHEET, row, col).unwrap().unwrap();
    (c.input, c.value, c.display)
}

#[test]
fn typing_a_formatted_number_sets_the_cells_format() {
    let mut workbook = Workbook::new();
    for (input, edit, value, display, format) in [
        (
            "$1,234.50",
            "1234.5",
            1234.5,
            "$1,234.50",
            with(K::Currency, None),
        ),
        ("12%", "12%", 0.12, "12%", with(K::Percent, Some("0%"))),
        (
            "1,234",
            "1234",
            1234.0,
            "1,234",
            with(K::Number, Some("#,##0")),
        ),
        (
            "1/2/2027",
            "1/2/2027",
            46_389.0,
            "1/2/2027",
            with(K::Date, None),
        ),
        (
            "2027-01-02",
            "1/2/2027",
            46_389.0,
            "2027-01-02",
            with(K::Date, Some("yyyy-mm-dd")),
        ),
        (
            "Jan 2, 2027",
            "1/2/2027",
            46_389.0,
            "Jan 2, 2027",
            with(K::Date, Some("mmm d, yyyy")),
        ),
        (
            "3:59 PM",
            "3:59:00 PM",
            959.0 / 1440.0,
            "3:59 PM",
            with(K::Time, Some("h:mm AM/PM")),
        ),
        (
            "15:59:00",
            "3:59:00 PM",
            959.0 / 1440.0,
            "15:59:00",
            with(K::Time, Some("H:mm:ss")),
        ),
        (
            "1/2/2027 3:59 PM",
            "1/2/2027 3:59:00 PM",
            46_389.0 + 959.0 / 1440.0,
            "1/2/2027 15:59:00",
            with(K::DateTime, None),
        ),
        (
            "1.5e3",
            "1500",
            1500.0,
            "1.50E+03",
            with(K::Scientific, None),
        ),
    ] {
        let mut workbook = Workbook::new();
        set(&mut workbook, 0, 0, input);
        let (shown_input, shown_value, shown_display) = cell(&workbook, 0, 0);
        assert_eq!(shown_input, edit, "{input}");
        let Value::Number(n) = shown_value else {
            panic!("{input} is a number");
        };
        assert!((n - value).abs() < 1e-9, "{input}: {n}");
        assert_eq!(shown_display, display, "{input}");
        assert_eq!(number_format(&workbook, 0, 0), Some(format), "{input}");
    }
    // A plain number leaves the cell's format alone.
    set(&mut workbook, 0, 0, "42");
    assert_eq!(number_format(&workbook, 0, 0), None);
    assert_eq!(cell(&workbook, 0, 0).2, "42");
}

#[test]
fn the_format_stays_when_a_plain_number_is_typed_after() {
    let mut workbook = Workbook::new();
    set(&mut workbook, 0, 0, "$5");
    set(&mut workbook, 0, 0, "7");
    assert_eq!(cell(&workbook, 0, 0).2, "$7");
    // A date in a cell of dates keeps that cell's way of writing them.
    set(&mut workbook, 1, 0, "2027-01-02");
    set(&mut workbook, 1, 0, "3/4/2027");
    assert_eq!(cell(&workbook, 1, 0).2, "2027-03-04");
    // Another kind of number gives the cell its own format.
    set(&mut workbook, 0, 0, "50%");
    assert_eq!(cell(&workbook, 0, 0).2, "50%");
    assert_eq!(cell(&workbook, 0, 0).0, "50%");
    // A number in a cell of dates shows as a date.
    set(&mut workbook, 1, 0, "1");
    assert_eq!(cell(&workbook, 1, 0).2, "1899-12-31");
}

#[test]
fn plain_text_cells_keep_what_is_typed_as_text() {
    let mut workbook = Workbook::new();
    for (i, input) in ["5", "$5", "1/2/2027", "=1+2", "TRUE", "'quoted", "words"]
        .iter()
        .enumerate()
    {
        let row = u32::try_from(i).unwrap();
        format_cell(&mut workbook, row, 0, kind(K::Text));
        set(&mut workbook, row, 0, input);
        let (edit, value, display) = cell(&workbook, row, 0);
        assert_eq!(edit, *input);
        assert_eq!(value, Value::Text((*input).into()));
        assert_eq!(display, *input);
        assert_eq!(number_format(&workbook, row, 0), Some(kind(K::Text)));
    }
}

#[test]
fn formula_results_show_with_their_cells_format() {
    let mut workbook = Workbook::new();
    set(&mut workbook, 0, 0, "$10.00");
    set(&mut workbook, 0, 1, "=A1*3");
    format_cell(&mut workbook, 0, 1, kind(K::Currency));
    assert_eq!(cell(&workbook, 0, 1).0, "=A1*3");
    assert_eq!(cell(&workbook, 0, 1).2, "$30.00");
    set(&mut workbook, 0, 2, "=A1/4");
    // With no format of its own, a formula's answer takes A1's currency, as in Sheets.
    assert_eq!(cell(&workbook, 0, 2).2, "$2.50");
    format_cell(&mut workbook, 0, 2, kind(K::Percent));
    assert_eq!(cell(&workbook, 0, 2).2, "250.00%");
    // A formula keeps its input in the formula bar, whatever its format.
    assert_eq!(cell(&workbook, 0, 2).0, "=A1/4");
    // Typed dates work in formulas: the day after 1/2/2027.
    set(&mut workbook, 1, 0, "1/2/2027");
    set(&mut workbook, 1, 1, "=A2+1");
    format_cell(&mut workbook, 1, 1, kind(K::Date));
    assert_eq!(cell(&workbook, 1, 1).2, "1/3/2027");
}

#[test]
fn the_formula_bar_shows_numbers_as_sheets_does() {
    let mut workbook = Workbook::new();
    set(&mut workbook, 0, 0, "0.125");
    format_cell(&mut workbook, 0, 0, kind(K::Percent));
    assert_eq!(cell(&workbook, 0, 0).0, "12.5%");
    format_cell(&mut workbook, 0, 0, kind(K::Currency));
    assert_eq!(cell(&workbook, 0, 0).0, "0.125");
    format_cell(&mut workbook, 0, 0, kind(K::Duration));
    assert_eq!(cell(&workbook, 0, 0).0, "3:00:00");
    format_cell(&mut workbook, 0, 0, custom("yyyy"));
    assert_eq!(cell(&workbook, 0, 0).0, "12/30/1899");
    format_cell(&mut workbook, 0, 0, custom("[Red]0.0%"));
    assert_eq!(cell(&workbook, 0, 0).0, "12.5%");
}

#[test]
fn typed_values_come_back_the_same_from_the_file() {
    let mut workbook = Workbook::new();
    for (row, input) in ["$1,234.50", "12%", "1/2/2027 3:59 PM", "1,234", "x"]
        .iter()
        .enumerate()
    {
        set(&mut workbook, u32::try_from(row).unwrap(), 0, input);
    }
    format_cell(&mut workbook, 5, 0, kind(K::Text));
    set(&mut workbook, 5, 0, "$5");
    // Typed as a percent, then shown automatically: it stays the number 0.12.
    set(&mut workbook, 6, 0, "12%");
    workbook
        .apply(Op::SetFormat {
            sheet: SHEET.into(),
            range: Range {
                start_row: 6,
                start_col: 0,
                end_row: 6,
                end_col: 0,
            },
            format: FormatPatch {
                number_format: Change::Clear,
                ..FormatPatch::default()
            },
        })
        .unwrap();
    assert_eq!(cell(&workbook, 6, 0).2, "0.12");
    let opened = usual_sheets::file::from_json(&usual_sheets::file::to_json(&workbook)).unwrap();
    assert_eq!(opened.cells(SHEET).unwrap(), workbook.cells(SHEET).unwrap());
    assert_eq!(
        opened.formats(SHEET).unwrap(),
        workbook.formats(SHEET).unwrap()
    );
}

#[test]
fn reopening_existing_numbers_does_not_apply_entry_precision() {
    let mut workbook = Workbook::new();
    set(&mut workbook, 0, 0, "1");
    let mut file: serde_json::Value =
        serde_json::from_str(&usual_sheets::file::to_json(&workbook)).unwrap();
    file["sheets"][0]["cells"][0]["input"] = serde_json::json!("12345678901234567");
    let opened = usual_sheets::file::from_json(&file.to_string()).unwrap();
    assert_eq!(cell(&opened, 0, 0).0, "12345678901234567");
}

#[test]
fn colours_reach_the_cell() {
    let mut workbook = Workbook::new();
    set(&mut workbook, 0, 0, "-3");
    format_cell(&mut workbook, 0, 0, custom("0;[Red]-0"));
    let c = workbook.cell(SHEET, 0, 0).unwrap().unwrap();
    assert_eq!(c.display, "-3");
    assert_eq!(c.color.as_deref(), Some("#ff0000"));
}

fn decimals(format: Option<&NumberFormat>, value: f64, more: bool) -> Option<NumberFormat> {
    numfmt::change_decimals(format, Some(&Value::Number(value)), more)
}

#[test]
fn decimal_places_change_as_sheets_changes_them() {
    // From automatic, one place more or fewer than the value shows.
    assert_eq!(
        decimals(None, 5.0, true),
        Some(with(K::Number, Some("0.0")))
    );
    assert_eq!(
        decimals(None, 1234.5678, true),
        Some(with(K::Number, Some("0.00000")))
    );
    assert_eq!(
        decimals(None, 1234.5678, false),
        Some(with(K::Number, Some("0.000")))
    );
    assert_eq!(
        decimals(None, 1.5, true),
        Some(with(K::Number, Some("0.00")))
    );
    assert_eq!(decimals(None, 5.0, false), Some(with(K::Number, Some("0"))));
    // Other kinds keep their kind, with a pattern of their own.
    assert_eq!(
        decimals(Some(&kind(K::Currency)), 5.0, true),
        Some(with(K::Currency, Some(r##""$"#,##0.000"##)))
    );
    assert_eq!(
        decimals(Some(&kind(K::Currency)), 5.0, false),
        Some(with(K::Currency, Some(r##""$"#,##0.0"##)))
    );
    assert_eq!(
        decimals(Some(&kind(K::CurrencyRounded)), 5.0, true),
        Some(with(K::CurrencyRounded, Some(r##""$"#,##0.0"##)))
    );
    assert_eq!(decimals(Some(&kind(K::CurrencyRounded)), 5.0, false), None);
    assert_eq!(
        decimals(Some(&with(K::Percent, Some("0%"))), 0.5, true),
        Some(with(K::Percent, Some("0.0%")))
    );
    assert_eq!(
        decimals(Some(&with(K::Percent, Some("0.0%"))), 0.5, true),
        Some(kind(K::Percent))
    );
    assert_eq!(
        decimals(Some(&with(K::Percent, Some("0.0%"))), 0.5, false),
        Some(with(K::Percent, Some("0%")))
    );
    assert_eq!(
        decimals(Some(&kind(K::Scientific)), 5.0, true),
        Some(with(K::Scientific, Some("0.000E+00")))
    );
    assert_eq!(
        decimals(Some(&kind(K::Financial)), 5.0, true),
        Some(with(K::Financial, Some("#,##0.000;(#,##0.000)")))
    );
    assert_eq!(
        decimals(Some(&kind(K::Accounting)), 5.0, false),
        Some(with(
            K::Accounting,
            Some(r#"_("$"* #,##0.0_);_("$"* \(#,##0.0\);_("$"* "-"??_);_(@_)"#)
        ))
    );
    assert_eq!(
        decimals(Some(&custom(r#"0.0" kg";[Red]-0"#)), 5.0, true),
        Some(custom(r#"0.00" kg";[Red]-0.0"#))
    );
    // Dates, times and plain text have none.
    for k in [K::Date, K::Time, K::DateTime, K::Duration, K::Text] {
        assert_eq!(decimals(Some(&kind(k)), 5.0, true), None, "{k:?}");
    }
    assert_eq!(
        numfmt::change_decimals(None, Some(&Value::Text("x".into())), true),
        Some(with(K::Number, Some("0.0")))
    );
}

#[test]
fn each_kind_has_sheets_pattern() {
    assert_eq!(numfmt::default_pattern(K::Number), Some("#,##0.00"));
    assert_eq!(numfmt::default_pattern(K::Automatic), None);
    assert_eq!(
        numfmt::pattern_of(&kind(K::Date)).as_deref(),
        Some("M/d/yyyy")
    );
    assert_eq!(numfmt::pattern_of(&custom("0.0")).as_deref(), Some("0.0"));
    assert_eq!(
        numfmt::pattern_of(&with(K::Percent, Some("0%"))).as_deref(),
        Some("0%")
    );
    assert_eq!(numfmt::pattern_of(&kind(K::Automatic)), None);
}

#[test]
fn an_input_kept_as_text_must_fit_with_its_apostrophe() {
    let mut workbook = Workbook::new();
    format_cell(&mut workbook, 0, 0, kind(K::Text));
    let before = workbook.clone();
    let refused = workbook.apply(Op::SetCell {
        sheet: SHEET.into(),
        row: 0,
        col: 0,
        input: format!("={}", "1".repeat(usual_sheets::MAX_INPUT_LEN - 1)),
    });
    assert!(matches!(
        refused,
        Err(usual_sheets::Error::InputTooLong { .. })
    ));
    assert_eq!(workbook, before);
}

// SHEETS-MODEL-007
#[test]
fn excel_entry_and_negative_elapsed_time() {
    let mut workbook = Workbook::new();
    for (row, (input, edit, display)) in [
        ("12345678901234567", "12345678901234500", "1.23457E+16"),
        ("(5)", "-5", "-5"),
        ("(1,234.50)", "-1234.5", "-1,234.50"),
        ("$5", "5", "$5"),
        ("5%", "5%", "5%"),
        ("1/1/1850", "1/1/1850", "1/1/1850"),
    ]
    .into_iter()
    .enumerate()
    {
        let row = u32::try_from(row).unwrap();
        set(&mut workbook, row, 0, input);
        let actual = cell(&workbook, row, 0);
        assert_eq!((actual.0.as_str(), actual.2.as_str()), (edit, display));
    }
    assert_eq!(cell(&workbook, 5, 0).1, Value::Text("1/1/1850".into()));
    assert_eq!(by("[h]:mm", -0.5), "########");
    set(&mut workbook, 6, 0, "-0.5");
    format_cell(&mut workbook, 6, 0, custom("[h]:mm"));
    let (edit, _, display) = cell(&workbook, 6, 0);
    assert_eq!((edit.as_str(), display.as_str()), ("-0.5", "########"));
}

#[test]
fn date_names_follow_the_formats_locale() {
    assert_eq!(
        by("[$-40C]dddd d mmmm yyyy", 40982.0),
        "mercredi 14 mars 2012"
    );
    assert_eq!(by("[$-407]ddd, d. mmm yyyy", 40982.0), "Mi, 14. Mär 2012");
}

// SHEETS-GRID-007
#[test]
fn entry_widths_grow_until_a_manual_resize_and_round_trip() {
    let mut workbook = Workbook::new();
    let width = |width, automatic| Op::SetColumnWidth {
        sheet: SHEET.into(),
        start: 0,
        end: 0,
        width,
        automatic,
    };
    workbook.apply(width(50, Some(true))).unwrap();
    assert!(workbook.layout(SHEET).unwrap().columns.is_empty());
    workbook.apply(width(80, Some(true))).unwrap();
    workbook.apply(width(76, Some(true))).unwrap();
    assert_eq!(workbook.layout(SHEET).unwrap().columns[0].width, Some(80));
    let mut opened =
        usual_sheets::file::from_json(&usual_sheets::file::to_json(&workbook)).unwrap();
    assert_eq!(
        opened.layout(SHEET).unwrap(),
        workbook.layout(SHEET).unwrap()
    );
    opened.apply(width(110, Some(true))).unwrap();
    assert_eq!(opened.layout(SHEET).unwrap().columns[0].width, Some(110));
    opened.apply(width(64, None)).unwrap();
    opened.apply(width(120, Some(true))).unwrap();
    let layout = opened.layout(SHEET).unwrap();
    assert_eq!(layout.columns[0].width, Some(64));
    assert_eq!(layout.columns[0].automatic, None);
}
