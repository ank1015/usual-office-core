//! The reads the editor's Insert work needs: a table's structure, the built-in table styles,
//! a picture's crop and adjustments, and a chart's spec and data.

use super::{Slides, out};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Slides {
    /// `SlidesTableView | null` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn table(&self, id: &str) -> Result<String, JsError> {
        out(&self.inner.table(id))
    }

    /// `SlidesTableStyleView[]` as JSON: the built-in styles in the gallery's order, then the
    /// file's own.
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = tableStyles)]
    pub fn table_styles(&self) -> Result<String, JsError> {
        out(&self.inner.table_styles())
    }

    /// `string[]` as JSON: the Picture Styles gallery's names, in its order.
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = pictureStyles)]
    pub fn picture_styles(&self) -> Result<String, JsError> {
        out(&self.inner.picture_styles())
    }

    /// `SlidesPictureView | null` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn picture(&self, id: &str) -> Result<String, JsError> {
        out(&self.inner.picture(id))
    }

    /// `SlidesChartView | null` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn chart(&self, id: &str) -> Result<String, JsError> {
        out(&self.inner.chart(id))
    }
}
