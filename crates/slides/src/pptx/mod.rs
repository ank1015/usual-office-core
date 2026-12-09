//! `PowerPoint`'s files (SLIDES-PPTX): read into a deck and written from one, with every part,
//! element and attribute the deck does not model kept and written back.
//!
//! **The same content.** A file opened and saved without changes gives the same parts, byte for
//! byte: each part no batch has changed is written as it was opened. Written from the model
//! instead ([`PptxOptions::from_model`]), every part is the same content: the same set of parts
//! with the same content types; relationships and content types the same sets; every XML part
//! the same elements by namespace and name, in the same order, with the same attributes (namespace
//! declarations aside, and `true`/`false` read as `1`/`0`) and the same text, white space between
//! elements aside; and every other part the same bytes.

mod read;
mod write;

pub use read::read;
pub use write::{PptxOptions, write};

/// The main content types a deck opens, by the file kind that has them.
pub(crate) const MAIN_TYPES: [(&str, &str); 6] = [
    (
        "pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
    ),
    (
        "pptm",
        "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
    ),
    (
        "potx",
        "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml",
    ),
    (
        "potm",
        "application/vnd.ms-powerpoint.template.macroEnabled.main+xml",
    ),
    (
        "ppsx",
        "application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml",
    ),
    (
        "ppsm",
        "application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml",
    ),
];

/// The extension of `p:presentation` that holds sections.
pub(crate) const SECTIONS_URI: &str = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";

/// A file kind to save as (SLIDES-PPTX-005).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Pptx,
    Potx,
    Ppsx,
}

impl Format {
    pub fn name(self) -> &'static str {
        match self {
            Format::Pptx => "pptx",
            Format::Potx => "potx",
            Format::Ppsx => "ppsx",
        }
    }
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    usual_ooxml::asset::sha256(bytes)
        .iter()
        .fold(String::new(), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
}
