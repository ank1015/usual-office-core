//! A document as a Word file (.docx, Office Open XML): written whole from a document, and read
//! into one (`spec/docs/files.md`). What both sides share is here: Word's names for the styles,
//! its highlight colours, and its units.

mod bands;
mod names;
mod read;
mod review;
mod style_properties;
mod write;

use serde::{Deserialize, Serialize};

use super::model::Doc;
use crate::{Document, Error};
mod date;

pub(crate) use read::read;
pub(crate) use write::write;

/// The namespace of `WordprocessingML`, Word's XML.
const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
/// Copy Word style properties using namespace-resolved names and escaped attributes.
fn write_style_element(
    out: &mut crate::ooxml::xml::Writer,
    el: &crate::ooxml::xml::Element,
    root: bool,
) {
    if el.ns != W {
        return;
    }
    let name = format!("w:{}", el.name);
    let attrs: Vec<_> = el
        .attributes
        .iter()
        .filter(|a| a.ns == W)
        .map(|a| (format!("w:{}", a.name), a.value.as_str()))
        .collect();
    let mut attributes: Vec<_> = attrs.iter().map(|(k, v)| (k.as_str(), *v)).collect();
    if root {
        attributes.push(("xmlns:w", W));
    }
    if el.elements().next().is_none() {
        out.empty(&name, &attributes);
    } else {
        out.open(&name, &attributes);
        for child in el.elements() {
            write_style_element(out, child, false);
        }
        out.close(&name);
    }
}
/// The namespace of relationships' IDs (`r:id`).
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// Each of the document's styles (DOCS-MODEL-003) as Word writes it: its ID, and its name in
/// `styles.xml` (Word's own names for its built-in ones, in lower case where Word's are).
const STYLE_IDS: &[(&str, &str, &str)] = &[
    ("Normal", "Normal", "Normal"),
    ("No Spacing", "NoSpacing", "No Spacing"),
    ("Heading 1", "Heading1", "heading 1"),
    ("Heading 2", "Heading2", "heading 2"),
    ("Heading 3", "Heading3", "heading 3"),
    ("Heading 4", "Heading4", "heading 4"),
    ("Heading 5", "Heading5", "heading 5"),
    ("Heading 6", "Heading6", "heading 6"),
    ("Title", "Title", "Title"),
    ("Subtitle", "Subtitle", "Subtitle"),
    ("Quote", "Quote", "Quote"),
    ("Header", "Header", "header"),
    ("Footer", "Footer", "footer"),
    (
        "Footnote Reference",
        "FootnoteReference",
        "footnote reference",
    ),
    ("Endnote Reference", "EndnoteReference", "endnote reference"),
    ("Endnote Text", "EndnoteText", "endnote text"),
    ("Hyperlink", "Hyperlink", "Hyperlink"),
    ("Heading 7", "Heading7", "heading 7"),
    ("Heading 8", "Heading8", "heading 8"),
    ("Heading 9", "Heading9", "heading 9"),
    ("Intense Quote", "IntenseQuote", "Intense Quote"),
    ("List Paragraph", "ListParagraph", "List Paragraph"),
    ("List Bullet", "ListBullet", "List Bullet"),
    ("List Number", "ListNumber", "List Number"),
    ("Caption", "Caption", "Caption"),
    ("Emphasis", "Emphasis", "Emphasis"),
    ("Subtle Emphasis", "SubtleEmphasis", "Subtle Emphasis"),
    ("Intense Emphasis", "IntenseEmphasis", "Intense Emphasis"),
    ("Strong", "Strong", "Strong"),
    ("Book Title", "BookTitle", "Book Title"),
    ("Footnote Text", "FootnoteText", "Footnote Text"),
    ("TOC Heading", "TOCHeading", "TOC Heading"),
    ("TOC 1", "TOC1", "toc 1"),
    ("TOC 2", "TOC2", "toc 2"),
    ("TOC 3", "TOC3", "toc 3"),
    ("TOC 4", "TOC4", "toc 4"),
    ("TOC 5", "TOC5", "toc 5"),
    ("TOC 6", "TOC6", "toc 6"),
    ("TOC 7", "TOC7", "toc 7"),
    ("TOC 8", "TOC8", "toc 8"),
    ("TOC 9", "TOC9", "toc 9"),
];

/// Word's highlight colours (`w:highlight`), by its names for them.
const HIGHLIGHTS: [(&str, &str); 16] = [
    ("yellow", "#FFFF00"),
    ("green", "#00FF00"),
    ("cyan", "#00FFFF"),
    ("magenta", "#FF00FF"),
    ("blue", "#0000FF"),
    ("red", "#FF0000"),
    ("darkBlue", "#000080"),
    ("darkCyan", "#008080"),
    ("darkGreen", "#008000"),
    ("darkMagenta", "#800080"),
    ("darkRed", "#800000"),
    ("darkYellow", "#808000"),
    ("darkGray", "#808080"),
    ("lightGray", "#C0C0C0"),
    ("black", "#000000"),
    ("white", "#FFFFFF"),
];

/// Twentieths of a point, as Word measures lengths (twips).
const TWIPS: f64 = 20.0;
/// Half-points, as Word measures font sizes.
const HALF_POINTS: f64 = 2.0;
/// 240ths of a line, as Word measures line spacing that is a multiple of one.
const LINES: f64 = 240.0;

/// A length in Word's units, rounded to a whole one as Word keeps them.
fn units(value: f64, unit: f64) -> i64 {
    // Lengths in a document are far inside an i64.
    #[allow(clippy::cast_possible_truncation)]
    let rounded = (value * unit).round() as i64;
    rounded
}

/// A length read in Word's units: the shortest decimal that is written back as the same whole
/// number of them, so that 259 240ths of a line read as 1.08 and 246 twips as 12.3 points.
fn from_units(raw: f64, unit: f64) -> f64 {
    let exact = raw / unit;
    let mut scale = 1.0;
    for _ in 0..6 {
        let rounded = (exact * scale).round() / scale;
        if (rounded * unit - raw).abs() < 0.5 {
            return rounded;
        }
        scale *= 10.0;
    }
    exact
}

/// What a .docx had that a document does not, left out as it was read: how many of each.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct DocxLeftOut {
    /// Unsupported pictures, shapes and charts.
    pub pictures: u32,
    /// Tables: their text is kept, a paragraph for each paragraph of their cells, in order.
    pub tables: u32,
    /// Text boxes: their text is kept, after the paragraph they are in.
    pub text_boxes: u32,
    /// Unresolved footnote and endnote references.
    pub notes: u32,
    pub comments: u32,
    /// Section headers and footers that could not be retained.
    pub headers_and_footers: u32,
    /// Unsupported links, with their text kept.
    pub links: u32,
    /// Unsupported tracked changes, read as accepted.
    pub tracked_changes: u32,
    /// Page, column and section breaks.
    pub breaks: u32,
    /// Paragraphs of a style not one of the document's: given the nearest that is (the one it
    /// is based on, or `Normal`), with what it set as their own formatting.
    pub styles: u32,
}

impl DocxLeftOut {
    /// Whether nothing was left out.
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// A .docx, read: the document it holds, and what it had that a document does not.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct DocxRead {
    /// Its paragraphs' IDs are `p1`, `p2`, … in order.
    pub doc: Doc,
    pub comments: Vec<crate::CommentThread>,
    pub left_out: DocxLeftOut,
    /// The bytes of its pictures and embedded parts, which the document names (CHANGE-ASSET-002).
    #[serde(skip)]
    pub assets: usual_ooxml::asset::Assets,
}

/// Reads a Word file (.docx) into a document.
///
/// # Errors
///
/// [`Error::InvalidDocx`] when it is not a Word file this reads: not a zip, damaged, or without
/// a document part.
pub fn doc_from_docx(bytes: &[u8]) -> Result<DocxRead, Error> {
    let (read, assets) = usual_ooxml::asset::reading(|| read(bytes));
    Ok(DocxRead { assets, ..read? })
}

fn resolve_objects(
    p: &mut super::Paragraph,
    notes: &std::collections::BTreeSet<String>,
) -> Result<(), Error> {
    for run in &mut p.runs {
        if let Some(super::DocObject::Note { note }) = &run.marks.object
            && !notes.contains(note)
        {
            return Err(Error::InvalidDoc(format!(
                "a note reference has no note {note:?}"
            )));
        }
    }
    Ok(())
}

impl Document {
    /// A document's Word file (.docx): its page, paragraphs, styles and lists, as Word writes
    /// them. The same document always gives the same bytes.
    ///
    /// # Errors
    ///
    /// Returns an error when a document value cannot be represented in Word format.
    pub fn docx(&self, title: &str) -> Result<Vec<u8>, Error> {
        if let Some(missing) = self
            .asset_ids()
            .iter()
            .find(|id| !self.assets().contains(id))
        {
            return Err(Error::InvalidDoc(format!(
                "the bytes of asset {missing} were not added"
            )));
        }
        let mut doc = self.doc.clone();
        let comments = &self.comments;
        let anchors = write::Anchors::prepare(&mut doc, comments);
        let notes = doc.notes.iter().map(|n| n.id.clone()).collect();
        for block in &mut doc.blocks {
            if let crate::DocBlock::Paragraph(p) = block {
                resolve_objects(p, &notes)?;
            }
        }
        for boxes in [false, true] {
            for (_, list) in doc.lists_mut(boxes) {
                for p in list {
                    resolve_objects(p, &notes)?;
                }
            }
        }
        super::references::labels(&mut doc);
        Ok(write(
            &doc,
            title,
            &self.doc_table_styles(),
            comments,
            anchors,
            self.assets(),
        ))
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lengths_read_back_as_the_shortest_decimal_written_the_same() {
        assert!((from_units(259.0, LINES) - 1.08).abs() < 1e-12);
        assert!((from_units(276.0, LINES) - 1.15).abs() < 1e-12);
        assert!((from_units(270.0, LINES) - 1.125).abs() < 1e-12);
        assert!((from_units(246.0, TWIPS) - 12.3).abs() < 1e-12);
        assert!((from_units(1440.0, TWIPS) - 72.0).abs() < 1e-12);
        assert_eq!(units(1.08, LINES), 259);
        assert_eq!(units(43.2, TWIPS), 864);
        assert_eq!(units(10.5, HALF_POINTS), 21);
    }
}
