//! Names and units shared by the package reader and writer.
use crate::{ImageFormat, NoteKind};

pub(super) const WP: &str =
    "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
pub(super) const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
pub(super) const PIC: &str = "http://schemas.openxmlformats.org/drawingml/2006/picture";
pub(super) const EMU: f64 = 12700.;
pub(super) const TABLE_STYLES: &[(&str, &str)] = &[
    ("Table Grid", "TableGrid"),
    ("Plain Table 1", "PlainTable1"),
    ("Grid Table 1 Light", "GridTable1Light"),
    ("Grid Table 4 - Accent 1", "GridTable4-Accent1"),
    ("List Table 3 - Accent 1", "ListTable3-Accent1"),
    ("Plain Table 2", "PlainTable2"),
    ("Plain Table 3", "PlainTable3"),
    ("Plain Table 4", "PlainTable4"),
    ("Plain Table 5", "PlainTable5"),
    ("Plain Table 6", "PlainTable6"),
    ("Plain Table 7", "PlainTable7"),
    ("Grid Table 1 - Accent 1", "GridTable1-Accent1"),
    ("Grid Table 2 - Accent 2", "GridTable2-Accent2"),
    ("Grid Table 3 - Accent 3", "GridTable3-Accent3"),
    ("Grid Table 5 - Accent 6", "GridTable5-Accent6"),
    ("Grid Table 6 - Accent 5", "GridTable6-Accent5"),
    ("Grid Table 7 - Accent 4", "GridTable7-Accent4"),
    ("List Table 1 - Accent 1", "ListTable1-Accent1"),
    ("List Table 2 - Accent 2", "ListTable2-Accent2"),
    ("List Table 3 - Accent 3", "ListTable3-Accent3"),
    ("List Table 4 - Accent 1", "ListTable4-Accent1"),
    ("List Table 5 - Accent 6", "ListTable5-Accent6"),
    ("List Table 6 - Accent 5", "ListTable6-Accent5"),
    ("List Table 7 - Accent 4", "ListTable7-Accent4"),
    ("Light Grid Accent 1", "LightGrid-Accent1"),
    ("Normal Table", "TableNormal"),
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
