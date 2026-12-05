//! Names and units shared by the package reader and writer.
use crate::{ImageFormat, NoteKind};

pub(super) const WP: &str =
    "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
pub(super) const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
pub(super) const PIC: &str = "http://schemas.openxmlformats.org/drawingml/2006/picture";
pub(super) const EMU: f64 = 12700.;
pub(super) const TABLE_STYLES: [(&str, &str); 5] = [
    ("Table Grid", "TableGrid"),
    ("Plain Table 1", "PlainTable1"),
    ("Grid Table 1 Light", "GridTable1Light"),
    ("Grid Table 4 - Accent 1", "GridTable4-Accent1"),
    ("List Table 3 - Accent 1", "ListTable3-Accent1"),
];

pub(super) const IMAGES: [(ImageFormat, &str, &str); 10] = [
    (ImageFormat::Svg, "svg", "image/svg+xml"),
    (ImageFormat::Wmf, "wmf", "image/x-wmf"),
    (ImageFormat::Emf, "emf", "image/x-emf"),
    (ImageFormat::Png, "png", "image/png"),
    (ImageFormat::Jpeg, "jpeg", "image/jpeg"),
    (ImageFormat::Gif, "gif", "image/gif"),
    (ImageFormat::Webp, "webp", "image/webp"),
    (ImageFormat::Bmp, "bmp", "image/bmp"),
    (ImageFormat::Tiff, "tiff", "image/tiff"),
    (ImageFormat::Ico, "ico", "image/x-icon"),
];
pub(super) fn note_name(kind: NoteKind) -> &'static str {
    match kind {
        NoteKind::Foot => "footnote",
        NoteKind::End => "endnote",
    }
}

pub(super) fn note_style(kind: NoteKind) -> &'static str {
    match kind {
        NoteKind::Foot => "FootnoteReference",
        NoteKind::End => "EndnoteReference",
    }
}
