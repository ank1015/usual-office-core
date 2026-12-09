//! The slides engine (decision 0039): a deck of masters, layouts and slides as `PresentationML`
//! holds them, with `DrawingML`'s shapes, text and themes from `usual-drawingml`; inheritance
//! from slide to layout to master to theme; `PowerPoint` files read and written with everything
//! the deck does not model kept; and the native JSON file.

mod error;
mod ids;
pub mod model;
pub mod pml;
#[cfg(feature = "files")]
pub mod pptx;

pub use error::Error;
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
