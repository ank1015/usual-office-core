//! `DrawingML` (ECMA-376 Part 1, §20 and §21), shared by the tabs that read and write Office's
//! drawings (decision 0039): colours and their modifiers, fills, lines, effects and 3D, preset
//! and custom geometry with its formulas, text bodies, themes, tables and table styles.
//!
//! Every element type keeps what it does not model ([`xml::Kept`]), so a part read and written
//! again has **the same content**: the same elements in the same order, with the same
//! attributes and the same text. Prefixes and namespace declarations may be written
//! differently where an element's namespace stays the same, white space between elements is not
//! kept, and booleans are written as `1` and `0`.
//!
//! Values are `DrawingML`'s own: lengths in EMU, angles in 60,000ths of a degree, percentages in
//! 1,000ths of a percent, font sizes in 100ths of a point.

extern crate self as usual_drawingml;

pub mod color;
pub mod geometry;
pub mod props;
pub mod table;
pub mod text;
pub mod theme;
pub mod xml;

pub use color::{Color, ColorContext, ColorHolder, ColorMod, ColorValue, Rgba};
pub use geometry::{CustomGeometry, Geometry, PresetGeometry};
pub use props::{Effects, Fill, Line, ShapeProps, ShapeStyle, Transform};
pub use text::{BodyProps, ListStyle, ParaProps, Paragraph, RunProps, TextBody, TextRun};
pub use theme::ThemeXml;
pub use xml::{Kept, Raw, XmlChoice, XmlElement};
