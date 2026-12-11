//! Printing as Excel does: its defaults, print titles, headers and footers, and page order.

use super::common;

use common::{FIRST, set};
use usual_sheets::{
    Error, HeaderFooter, HeaderFooterRun, HeaderFooterText, LineSpan, Op, PageOrder, PageSetup,
    PaperSize, PrintFields, PrintPage, PrintPlanRequest, PrintScope, RunScript, RunUnderline,
    Workbook, file,
};

fn plan(workbook: &Workbook, scope: PrintScope) -> Vec<PrintPage> {
    workbook
        .print_plan(&PrintPlanRequest {
            sheet: FIRST.into(),
            scope,
            selection: None,
            ignore_print_area: None,
            setup: None,
            fields: Some(PrintFields {
                file_name: "Budget".into(),
                date: "11/29/2026".into(),
                time: "9:30 AM".into(),
            }),
        })
        .unwrap()
}

fn sections(left: &str, center: &str, right: &str) -> HeaderFooterText {
    HeaderFooterText {
        left: left.into(),
        center: center.into(),
        right: right.into(),
    }
}

fn span(start: u32, end: u32) -> LineSpan {
    LineSpan { start, end }
}

#[test]
fn print_uses_jis_b_series_paper_dimensions() {
    let mut workbook = Workbook::new();
    set(&mut workbook, "A1", "data");
    for (paper, width_mm, height_mm) in
        [(PaperSize::B4, 257.0, 364.0), (PaperSize::B5, 182.0, 257.0)]
    {
        workbook
            .apply(Op::SetPageSetup {
                sheet: FIRST.into(),
                setup: PageSetup {
                    paper,
                    ..PageSetup::default()
                },
            })
            .unwrap();
        let page = &plan(&workbook, PrintScope::Sheet)[0];
        assert!((page.paper_width - width_mm / 25.4 * 96.0).abs() < 1e-8);
        assert!((page.paper_height - height_mm / 25.4 * 96.0).abs() < 1e-8);
    }
}

#[test]
fn gridlines_and_frozen_rows_are_not_printed_unless_asked() {
    let setup = PageSetup::default();
    assert!(!setup.gridlines);
    assert!(!setup.repeat_frozen_rows);
    assert_eq!(setup.page_order, PageOrder::DownThenOver);

    let mut workbook = Workbook::new();
    set(&mut workbook, "A100", "last");
    workbook
        .apply(Op::Freeze {
            sheet: FIRST.into(),
            rows: 1,
            columns: 0,
        })
        .unwrap();
    // 45 rows of 20 pixels fit Letter's 912 between its normal margins.
    let pages = plan(&workbook, PrintScope::Sheet);
    assert_eq!(pages.len(), 3);
    assert_eq!(pages[1].rows[0], 45);
    assert!(!pages[0].setup.gridlines);

    workbook
        .apply(Op::SetPageSetup {
            sheet: FIRST.into(),
            setup: PageSetup {
                repeat_frozen_rows: true,
                ..setup
            },
        })
        .unwrap();
    let pages = plan(&workbook, PrintScope::Sheet);
    assert_eq!(pages[1].rows[..2], [0, 45]);
}

#[test]
fn print_titles_repeat_on_every_page_and_move_with_their_rows() {
    let mut workbook = Workbook::new();
    set(&mut workbook, "A100", "last");
    // 12 columns: two pages across.
    set(&mut workbook, "L1", "wide");
    for op in [
        Op::SetPrintTitles {
            sheet: FIRST.into(),
            rows: Some(span(0, 1)),
            columns: Some(span(0, 0)),
        },
        // The area starts after the titles: they are on its first page too.
        Op::SetPrintAreas {
            sheet: FIRST.into(),
            areas: vec![usual_sheets::Range {
                start_row: 4,
                start_col: 2,
                end_row: 99,
                end_col: 11,
            }],
        },
    ] {
        workbook.apply(op).unwrap();
    }
    let pages = plan(&workbook, PrintScope::Sheet);
    for page in &pages {
        assert_eq!(page.rows[..2], [0, 1]);
        assert_eq!(page.columns[0], 0);
    }
    // 43 rows after the two titles fill the first page.
    assert_eq!(pages[0].rows[2], 4);
    assert_eq!(pages[0].rows.len(), 45);
    assert_eq!(pages[1].rows[2], 47);

    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 1,
            count: 2,
        })
        .unwrap();
    let layout = workbook.page_layout(FIRST).unwrap();
    assert_eq!(layout.print_titles.rows, Some(span(0, 3)));
    workbook
        .apply(Op::DeleteColumns {
            sheet: FIRST.into(),
            start: 0,
            end: 0,
        })
        .unwrap();
    assert_eq!(
        workbook.page_layout(FIRST).unwrap().print_titles.columns,
        None
    );
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );

    let before = workbook.clone();
    for op in [
        Op::SetPrintTitles {
            sheet: FIRST.into(),
            rows: Some(span(3, 2)),
            columns: None,
        },
        Op::SetPrintTitles {
            sheet: FIRST.into(),
            rows: None,
            columns: Some(span(0, 20_000)),
        },
    ] {
        assert!(matches!(workbook.apply(op), Err(Error::Bounds(_))));
        assert_eq!(workbook, before);
    }
}

fn run(text: &str) -> HeaderFooterRun {
    HeaderFooterRun {
        text: text.into(),
        ..HeaderFooterRun::default()
    }
}

/// The one page of a sheet with this header and footer.
fn with_header_footer(header: HeaderFooterText, footer: HeaderFooterText) -> PrintPage {
    let mut workbook = Workbook::new();
    set(&mut workbook, "A1", "x");
    workbook
        .apply(Op::SetHeaderFooter {
            sheet: FIRST.into(),
            header_footer: Box::new(HeaderFooter {
                header,
                footer,
                ..HeaderFooter::default()
            }),
        })
        .unwrap();
    plan(&workbook, PrintScope::Sheet).remove(0)
}

#[test]
fn headers_and_footers_apply_excels_formatting_codes() {
    let page = with_header_footer(
        sections(
            "&BBold&B plain &IItalic &UUnder&U&I",
            "&\"Georgia,Bold Italic\"&14Title &10small",
            "&KFF0000Red &E2x&E &SOld&S &Xup&X&Ydown",
        ),
        HeaderFooterText::default(),
    );
    let runs = &page.header_runs;
    assert_eq!(
        runs.left,
        [
            HeaderFooterRun {
                bold: true,
                ..run("Bold")
            },
            run(" plain "),
            HeaderFooterRun {
                italic: true,
                ..run("Italic ")
            },
            HeaderFooterRun {
                italic: true,
                underline: Some(RunUnderline::Single),
                ..run("Under")
            },
        ]
    );
    let georgia = HeaderFooterRun {
        bold: true,
        italic: true,
        font: Some("Georgia".into()),
        ..run("")
    };
    assert_eq!(
        runs.center,
        [
            HeaderFooterRun {
                size: Some(14.0),
                ..run("Title ")
            }
            .with(&georgia),
            HeaderFooterRun {
                size: Some(10.0),
                ..run("small")
            }
            .with(&georgia),
        ]
    );
    let red = |r: HeaderFooterRun| HeaderFooterRun {
        color: Some("#ff0000".into()),
        ..r
    };
    assert_eq!(
        runs.right,
        [
            red(run("Red ")),
            red(HeaderFooterRun {
                underline: Some(RunUnderline::Double),
                ..run("2x")
            }),
            red(run(" ")),
            red(HeaderFooterRun {
                strikethrough: true,
                ..run("Old")
            }),
            red(run(" ")),
            red(HeaderFooterRun {
                script: Some(RunScript::Superscript),
                ..run("up")
            }),
            red(HeaderFooterRun {
                script: Some(RunScript::Subscript),
                ..run("down")
            }),
        ]
    );
    // The text alone, the codes worked out and the formatting left out.
    assert_eq!(
        page.header,
        sections(
            "Bold plain Italic Under",
            "Title small",
            "Red 2x Old updown"
        )
    );
}

#[test]
fn a_page_number_in_a_font_style_a_size_alone_and_an_unclosed_font() {
    let page = with_header_footer(
        HeaderFooterText::default(),
        sections("&\"-,Bold\"&P of &N", "&12", "&\"Arial"),
    );
    assert_eq!(
        page.footer_runs.left,
        [HeaderFooterRun {
            bold: true,
            ..run("1 of 1")
        }]
    );
    // A size alone shows nothing; an unclosed font is shown as typed.
    assert!(page.footer_runs.center.is_empty());
    assert_eq!(page.footer_runs.right, [run("&\"Arial")]);
}

trait With {
    /// This run's text and size, in the font and style of `other`.
    fn with(self, other: &HeaderFooterRun) -> HeaderFooterRun;
}

impl With for HeaderFooterRun {
    fn with(self, other: &HeaderFooterRun) -> HeaderFooterRun {
        HeaderFooterRun {
            text: self.text,
            size: self.size,
            ..other.clone()
        }
    }
}

#[test]
fn headers_and_footers_work_out_excels_codes_with_a_different_first_page() {
    let mut workbook = Workbook::new();
    set(&mut workbook, "A100", "last");
    workbook
        .apply(Op::AddSheet {
            id: "two".into(),
            name: "Notes".into(),
        })
        .unwrap();
    set_two(&mut workbook);
    let texts = HeaderFooter {
        header: sections("&F", "&A", "&D &T"),
        footer: sections("", "Page &P of &N", "R&&D &Q"),
        different_first: true,
        first_header: sections("", "Cover", ""),
        first_footer: HeaderFooterText::default(),
    };
    for sheet in [FIRST, "two"] {
        workbook
            .apply(Op::SetHeaderFooter {
                sheet: sheet.into(),
                header_footer: Box::new(texts.clone()),
            })
            .unwrap();
    }
    let pages = plan(&workbook, PrintScope::Workbook);
    assert_eq!(pages.len(), 4);
    assert_eq!(pages[0].header, sections("", "Cover", ""));
    assert_eq!(pages[0].footer, HeaderFooterText::default());
    assert_eq!(
        pages[1].header,
        sections("Budget", "Sheet1", "11/29/2026 9:30 AM")
    );
    // An unknown code is shown as typed.
    assert_eq!(pages[1].footer, sections("", "Page 2 of 4", "R&D &Q"));
    // The next sheet's first page is its own first page.
    assert_eq!(pages[3].sheet, "two");
    assert_eq!(pages[3].header, sections("", "Cover", ""));
    // Normal margins put them 0.3 inches from the paper's edges.
    assert!((pages[0].header_margin - 28.8).abs() < 1e-9);
    assert!((pages[0].footer_margin - 28.8).abs() < 1e-9);
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );

    let before = workbook.clone();
    let long = HeaderFooter {
        footer: sections(&"x".repeat(200), &"y".repeat(56), ""),
        ..texts
    };
    assert!(matches!(
        workbook.apply(Op::SetHeaderFooter {
            sheet: FIRST.into(),
            header_footer: Box::new(long),
        }),
        Err(Error::Bounds(_))
    ));
    assert_eq!(workbook, before);
}

fn set_two(workbook: &mut Workbook) {
    common::set_on(workbook, "two", "A1", "note");
}

#[test]
fn pages_go_down_then_over_or_over_then_down() {
    let mut workbook = Workbook::new();
    // Two pages down, two across.
    set(&mut workbook, "L60", "corner");
    let firsts = |pages: &[PrintPage]| {
        pages
            .iter()
            .map(|page| (page.rows[0], page.columns[0]))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        firsts(&plan(&workbook, PrintScope::Sheet)),
        [(0, 0), (45, 0), (0, 10), (45, 10)]
    );
    workbook
        .apply(Op::SetPageSetup {
            sheet: FIRST.into(),
            setup: PageSetup {
                page_order: PageOrder::OverThenDown,
                ..PageSetup::default()
            },
        })
        .unwrap();
    assert_eq!(
        firsts(&plan(&workbook, PrintScope::Sheet)),
        [(0, 0), (0, 10), (45, 0), (45, 10)]
    );
    assert_eq!(
        file::from_json(&file::to_json(&workbook)).unwrap(),
        workbook
    );
}
