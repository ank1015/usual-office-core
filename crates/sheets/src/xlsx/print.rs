use super::{Omissions, SpreadsheetElement};
use crate::{
    HeaderFooter, HeaderFooterText, LineSpan, Op, PageMargins, PageOrder, PageOrientation,
    PageScale, PageSetup, PaperSize, PrintColor, Workbook, parse_range,
};
use usual_ooxml::xml::Element;

pub(super) const PAPERS: &[(&str, PaperSize)] = &[
    ("1", PaperSize::Letter),
    ("3", PaperSize::Tabloid),
    ("5", PaperSize::Legal),
    ("6", PaperSize::Statement),
    ("7", PaperSize::Executive),
    ("8", PaperSize::A3),
    ("9", PaperSize::A4),
    ("11", PaperSize::A5),
    ("12", PaperSize::B4),
    ("13", PaperSize::B5),
];

fn sections(text: &str) -> HeaderFooterText {
    let mut result = HeaderFooterText::default();
    let mut dest = &mut result.center;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '&' {
            match chars.peek() {
                Some('L') => dest = &mut result.left,
                Some('C') => dest = &mut result.center,
                Some('R') => dest = &mut result.right,
                Some('&') => dest.push_str("&&"),
                _ => {
                    dest.push(ch);
                    continue;
                }
            }
            chars.next();
        } else {
            dest.push(ch);
        }
    }
    result
}
pub(super) fn read(book: &mut Workbook, id: &str, root: &Element, omitted: &mut Omissions) {
    let mut setup = PageSetup::default();
    if let Some(e) = root.child_s("printOptions") {
        setup.gridlines = e.flag("gridLines");
        setup.headings = e.flag("headings");
        setup.centering.horizontal = e.flag("horizontalCentered");
        setup.centering.vertical = e.flag("verticalCentered");
    }
    if let Some(e) = root.child_s("pageMargins") {
        let inch = |name, default| e.a(name).and_then(|n| n.parse().ok()).unwrap_or(default);
        let dims = [
            inch("top", 0.75),
            inch("bottom", 0.75),
            inch("left", 0.7),
            inch("right", 0.7),
        ];
        setup.margins = match dims {
            [0.75, 0.75, 0.7, 0.7] => PageMargins::Normal,
            [1., 1., 1., 1.] => PageMargins::Wide,
            [0.75, 0.75, 0.25, 0.25] => PageMargins::Narrow,
            [top, bottom, left, right] => PageMargins::Custom {
                top,
                bottom,
                left,
                right,
            },
        };
    }
    if let Some(e) = root.child_s("pageSetup") {
        if let Some(n) = e.a("paperSize") {
            if let Some((_, paper)) = PAPERS.iter().find(|(code, _)| *code == n) {
                setup.paper = *paper;
            } else {
                omitted.insert(format!("paper size {n}"));
            }
        }
        if e.a("orientation") == Some("landscape") {
            setup.orientation = PageOrientation::Landscape;
        }
        if e.flag("blackAndWhite") {
            setup.color = PrintColor::BlackAndWhite;
        }
        if e.a("pageOrder") == Some("overThenDown") {
            setup.page_order = PageOrder::OverThenDown;
        }
        let n = |name, default| e.a(name).and_then(|s| s.parse().ok()).unwrap_or(default);
        if root
            .child_s("sheetPr")
            .and_then(|p| p.child_s("pageSetUpPr"))
            .is_some_and(|p| p.flag("fitToPage"))
        {
            setup.scale = match (n("fitToWidth", 1), n("fitToHeight", 1)) {
                (1, 1) => PageScale::FitPage,
                (1, 0) => PageScale::FitColumns,
                (0, 1) => PageScale::FitRows,
                (width, height) => PageScale::FitTo { width, height },
            };
        } else if n("scale", 100) != 100 {
            setup.scale = PageScale::Custom {
                percent: n("scale", 100),
            };
        }
    }
    if book
        .apply_op(Op::SetPageSetup {
            sheet: id.into(),
            setup,
        })
        .is_err()
    {
        omitted.insert("unsupported page setup".into());
    }
    headers(book, id, root, omitted);
    for (tag, row) in [("rowBreaks", true), ("colBreaks", false)] {
        for br in root
            .child_s(tag)
            .into_iter()
            .flat_map(|e| e.children_s("brk"))
        {
            if let Some(index) = br.a("id").and_then(|n| n.parse().ok()) {
                let _ = book.apply_op(Op::SetPageBreak {
                    sheet: id.into(),
                    row: row.then_some(index),
                    column: (!row).then_some(index),
                    enabled: true,
                });
            }
        }
    }
}

pub(super) fn name(book: &mut Workbook, id: &str, el: &Element, omitted: &mut Omissions) -> bool {
    let area = match el.a("name") {
        Some("_xlnm.Print_Area") => true,
        Some("_xlnm.Print_Titles") => false,
        _ => return false,
    };
    let value = el.text();
    let mut quoted = false;
    let mut rows = None;
    let mut columns = None;
    let mut areas = Vec::new();
    for part in value.split(|c| {
        if c == '\'' {
            quoted = !quoted;
        }
        c == ',' && !quoted
    }) {
        let address = part.rsplit_once('!').map_or(part, |(_, addr)| addr);
        if let Ok(range) = parse_range(address) {
            if area {
                areas.push(range);
            } else if range.end_col == crate::MAX_COLS - 1 {
                rows = Some(LineSpan {
                    start: range.start_row,
                    end: range.end_row,
                });
            } else {
                columns = Some(LineSpan {
                    start: range.start_col,
                    end: range.end_col,
                });
            }
        } else {
            omitted.insert(format!("print reference {address}"));
        }
    }
    let op = if area {
        Op::SetPrintAreas {
            sheet: id.into(),
            areas,
        }
    } else {
        Op::SetPrintTitles {
            sheet: id.into(),
            rows,
            columns,
        }
    };
    if book.apply_op(op).is_err() {
        omitted.insert("print areas or titles".into());
    }
    true
}

fn headers(book: &mut Workbook, id: &str, root: &Element, omitted: &mut Omissions) {
    if let Some(e) = root.child_s("headerFooter") {
        let text = |name| {
            e.child_s(name)
                .map_or_else(HeaderFooterText::default, |v| sections(&v.text()))
        };
        let hf = HeaderFooter {
            header: text("oddHeader"),
            footer: text("oddFooter"),
            first_header: text("firstHeader"),
            first_footer: text("firstFooter"),
            different_first: e.flag("differentFirst"),
        };
        if e.flag("differentOddEven") {
            omitted.insert("even-page header and footer".into());
        }
        if book
            .apply_op(Op::SetHeaderFooter {
                sheet: id.into(),
                header_footer: Box::new(hf),
            })
            .is_err()
        {
            omitted.insert("header or footer".into());
        }
    }
}
