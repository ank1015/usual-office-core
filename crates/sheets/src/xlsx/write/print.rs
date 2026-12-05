use super::{Xml, bit};
use crate::{
    HeaderFooter, HeaderFooterText, PageMargins, PageOrder, PageOrientation, PageScale, PrintColor,
    Range, cell::column_name, sheet::Sheet, xlsx::print::PAPERS,
};
use usual_ooxml::xml::Writer;

pub(super) fn fit(scale: PageScale) -> Option<(u32, u32)> {
    match scale {
        PageScale::FitPage => Some((1, 1)),
        PageScale::FitColumns => Some((1, 0)),
        PageScale::FitRows => Some((0, 1)),
        PageScale::FitTo { width, height } => Some((width, height)),
        _ => None,
    }
}
pub(super) fn qualified(sheet: &str, addr: &str) -> String {
    format!("'{}'!{addr}", sheet.replace('\'', "''"))
}
pub(super) fn absolute(range: Range) -> String {
    let at = |row, col| format!("${}${}", column_name(col), row + 1);
    let a = at(range.start_row, range.start_col);
    if range.is_single_cell() {
        a
    } else {
        format!("{a}:{}", at(range.end_row, range.end_col))
    }
}
pub(super) fn names(w: &mut Writer, i: usize, s: &Sheet) {
    let p = &s.page_layout;
    let index = i.to_string();
    let mut name = |tag, places: Vec<String>| {
        if !places.is_empty() {
            w.leaf(
                "definedName",
                &[("name", tag), ("localSheetId", &index)],
                &places
                    .iter()
                    .map(|a| qualified(&s.name, a))
                    .collect::<Vec<_>>()
                    .join(","),
            );
        }
    };
    name(
        "_xlnm.Print_Area",
        p.print_areas.iter().copied().map(absolute).collect(),
    );
    let mut titles = Vec::new();
    if let Some(r) = p.print_titles.rows {
        titles.push(format!("${}:${}", r.start + 1, r.end + 1));
    } else if p.setup.repeat_frozen_rows && s.rows.frozen > 0 {
        titles.push(format!("$1:${}", s.rows.frozen));
    }
    if let Some(c) = p.print_titles.columns {
        titles.push(format!("${}:${}", column_name(c.start), column_name(c.end)));
    }
    name("_xlnm.Print_Titles", titles);
}
pub(super) fn write(w: &mut Writer, s: &Sheet) {
    let p = &s.page_layout;
    let setup = p.setup;
    w.empty(
        "printOptions",
        &[
            ("gridLines", bit(setup.gridlines)),
            ("headings", bit(setup.headings)),
            ("horizontalCentered", bit(setup.centering.horizontal)),
            ("verticalCentered", bit(setup.centering.vertical)),
        ],
    );
    let (top, bottom, left, right) = match setup.margins {
        PageMargins::Normal => (0.75, 0.75, 0.7, 0.7),
        PageMargins::Narrow => (0.75, 0.75, 0.25, 0.25),
        PageMargins::Wide => (1., 1., 1., 1.),
        PageMargins::Custom {
            top,
            bottom,
            left,
            right,
        } => (top, bottom, left, right),
    };
    w.empty(
        "pageMargins",
        &[
            ("top", &top.to_string()),
            ("bottom", &bottom.to_string()),
            ("left", &left.to_string()),
            ("right", &right.to_string()),
            ("header", "0.3"),
            ("footer", "0.3"),
        ],
    );
    let mut a = vec![
        (
            "paperSize",
            PAPERS
                .iter()
                .find(|(_, p)| *p == setup.paper)
                .map_or("1", |(n, _)| *n)
                .into(),
        ),
        (
            "orientation",
            if setup.orientation == PageOrientation::Landscape {
                "landscape"
            } else {
                "portrait"
            }
            .into(),
        ),
        (
            "blackAndWhite",
            bit(setup.color == PrintColor::BlackAndWhite).into(),
        ),
        (
            "pageOrder",
            if setup.page_order == PageOrder::OverThenDown {
                "overThenDown"
            } else {
                "downThenOver"
            }
            .into(),
        ),
    ];
    if let Some((x, y)) = fit(setup.scale) {
        a.push(("fitToWidth", x.to_string()));
        a.push(("fitToHeight", y.to_string()));
    } else if let PageScale::Custom { percent } = setup.scale {
        a.push(("scale", percent.to_string()));
    }
    w.empty_attrs("pageSetup", &a);
    headers(w, &p.header_footer);
    for (tag, breaks, max) in [
        ("rowBreaks", &p.row_breaks, crate::MAX_COLS - 1),
        ("colBreaks", &p.column_breaks, crate::MAX_ROWS - 1),
    ] {
        if !breaks.is_empty() {
            w.open(
                tag,
                &[
                    ("count", &breaks.len().to_string()),
                    ("manualBreakCount", &breaks.len().to_string()),
                ],
            );
            for n in breaks {
                w.empty(
                    "brk",
                    &[
                        ("id", &n.to_string()),
                        ("max", &max.to_string()),
                        ("man", "1"),
                    ],
                );
            }
            w.close(tag);
        }
    }
}

fn headers(w: &mut Writer, hf: &HeaderFooter) {
    if *hf != HeaderFooter::default() {
        w.open(
            "headerFooter",
            &[("differentFirst", bit(hf.different_first))],
        );
        for (tag, text) in [
            ("oddHeader", &hf.header),
            ("oddFooter", &hf.footer),
            ("firstHeader", &hf.first_header),
            ("firstFooter", &hf.first_footer),
        ] {
            if *text != HeaderFooterText::default() {
                let mut sections = String::new();
                for (key, v) in [
                    ("&L", &text.left),
                    ("&C", &text.center),
                    ("&R", &text.right),
                ] {
                    if !v.is_empty() {
                        sections += key;
                        sections += v;
                    }
                }
                w.leaf(tag, &[], &sections);
            }
        }
        w.close("headerFooter");
    }
}
