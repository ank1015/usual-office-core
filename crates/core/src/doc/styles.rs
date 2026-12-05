//! The styles every document has: Word's built-in ones, with their looks as Word's before 2023
//! (Calibri), so that the app, agents and a .docx written later agree (decision 0029).

use super::model::{DocStyle, ParagraphAlign};

/// A style, as the table in `spec/docs/engine.md` (DOCS-MODEL-003) has it.
struct Built {
    name: &'static str,
    font: &'static str,
    size: f64,
    color: &'static str,
    italic: bool,
    centred: bool,
    indent: Option<f64>,
    letter_spacing: Option<f64>,
    before: f64,
    after: f64,
    line: f64,
    next: Option<&'static str>,
}

const BODY: &str = "Calibri";
const HEADINGS: &str = "Calibri Light";

const fn style(name: &'static str, font: &'static str, size: f64, color: &'static str) -> Built {
    Built {
        name,
        font,
        size,
        color,
        italic: false,
        centred: false,
        indent: None,
        letter_spacing: None,
        before: 0.0,
        after: 0.0,
        line: 1.08,
        next: None,
    }
}

const fn heading(name: &'static str, size: f64, color: &'static str, before: f64) -> Built {
    Built {
        before,
        next: Some(NORMAL),
        ..style(name, HEADINGS, size, color)
    }
}

/// The style a paragraph has unless it is given another.
pub(crate) const NORMAL: &str = "Normal";

const STYLES: [Built; 20] = [
    Built {
        after: 8.0,
        ..style(NORMAL, BODY, 11.0, "#000000")
    },
    Built {
        line: 1.0,
        ..style("No Spacing", BODY, 11.0, "#000000")
    },
    heading("Heading 1", 16.0, "#2F5496", 12.0),
    heading("Heading 2", 13.0, "#2F5496", 2.0),
    heading("Heading 3", 12.0, "#1F3763", 2.0),
    Built {
        italic: true,
        ..heading("Heading 4", 11.0, "#2F5496", 2.0)
    },
    heading("Heading 5", 11.0, "#2F5496", 2.0),
    heading("Heading 6", 11.0, "#1F3763", 2.0),
    heading("Heading 7", 11.0, "#1F3763", 2.0),
    heading("Heading 8", 11.0, "#1F3763", 2.0),
    heading("Heading 9", 11.0, "#1F3763", 2.0),
    Built {
        letter_spacing: Some(-0.5),
        line: 1.0,
        next: Some(NORMAL),
        ..style("Title", HEADINGS, 28.0, "#000000")
    },
    Built {
        letter_spacing: Some(0.75),
        after: 8.0,
        next: Some(NORMAL),
        ..style("Subtitle", BODY, 11.0, "#5A5A5A")
    },
    Built {
        italic: true,
        centred: true,
        indent: Some(43.2),
        before: 10.0,
        after: 8.0,
        ..style("Quote", BODY, 11.0, "#404040")
    },
    Built {
        line: 1.0,
        ..style("Header", BODY, 11.0, "#000000")
    },
    Built {
        line: 1.0,
        ..style("Footer", BODY, 11.0, "#000000")
    },
    Built {
        italic: true,
        next: Some(NORMAL),
        ..style("Caption", BODY, 9.0, "#44546A")
    },
    style("Footnote Text", BODY, 10.0, "#000000"),
    style("Endnote Text", BODY, 10.0, "#000000"),
    style("Hyperlink", BODY, 11.0, "#0563C1"),
];

/// Every style a document has, in the order Word lists them.
pub(crate) fn all() -> Vec<DocStyle> {
    STYLES
        .iter()
        .map(|built| DocStyle {
            name: built.name.to_owned(),
            font: built.font.to_owned(),
            size: built.size,
            color: built.color.to_owned(),
            bold: None,
            underline: (built.name == "Hyperlink").then_some(true),
            italic: built.italic.then_some(true),
            align: built.centred.then_some(ParagraphAlign::Center),
            space_before: built.before,
            space_after: built.after,
            line_spacing: built.line,
            indent_left: built.indent,
            indent_right: built.indent,
            letter_spacing: built.letter_spacing,
            next: built.next.map(str::to_owned),
        })
        .collect()
}

/// Whether a document has a style of this name.
pub(crate) fn is_style(name: &str) -> bool {
    STYLES.iter().any(|built| built.name == name)
}

/// The style of the paragraph Enter makes at the end of one of this style.
pub(crate) fn next_of(name: &str) -> Option<&'static str> {
    STYLES
        .iter()
        .find(|built| built.name == name)
        .and_then(|built| built.next)
}
