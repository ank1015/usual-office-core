//! The slides engine (decision 0039): a deck of masters, layouts and slides as `PresentationML`
//! holds them, with `DrawingML`'s shapes, text and themes from `usual-drawingml`; inheritance
//! from slide to layout to master to theme; `PowerPoint` files read and written with everything
//! the deck does not model kept; and the native JSON file.
#![recursion_limit = "1024"]

pub mod api;
mod apply;
pub mod chart;
mod checkpoint;
#[cfg(feature = "views")]
pub mod display;
mod edit;
#[cfg(feature = "views")]
pub mod editing;
mod error;
#[cfg(feature = "views")]
pub mod fonts;
mod ids;
#[cfg(feature = "views")]
pub mod insert;
#[cfg(feature = "json-snapshots")]
mod json;
pub mod model;
pub mod motion;
pub mod ops;
#[cfg(feature = "views")]
pub mod pages;
pub mod pml;
#[cfg(feature = "files")]
pub mod pptx;
#[cfg(feature = "views")]
pub mod reads;
pub mod resolve;
#[cfg(feature = "schema")]
pub mod schema;
pub mod styles;
mod tab;
pub mod template;
pub mod timing;
#[cfg(feature = "views")]
pub mod view;
pub(crate) mod xml_serde;

pub use error::Error;
#[cfg(feature = "json-snapshots")]
pub use json::{FORMAT, VERSION};
pub use model::Deck;
pub use usual_drawingml as drawingml;

#[cfg(feature = "files")]
impl Deck {
    /// Opens a `PowerPoint` file (SLIDES-PPTX-001).
    ///
    /// # Errors
    ///
    /// `invalid_file`, saying why.
    pub fn from_pptx(bytes: &[u8]) -> Result<Deck, Error> {
        pptx::read(bytes)
    }

    /// Saves it as a `PowerPoint` file (SLIDES-PPTX-005).
    pub fn to_pptx(&self, options: &pptx::PptxOptions) -> Vec<u8> {
        pptx::write(self, options)
    }
}

/// The SHA-256 of bytes, in lowercase hex, as assets name it (SLIDES-MODEL-015).
pub(crate) use usual_base::asset::id as sha256_hex;
