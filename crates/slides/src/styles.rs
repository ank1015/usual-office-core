//! The Shape Styles gallery: the theme's shape styles by colour (SLIDES-THEME-006).

use crate::api::{ColorObject, ColorSpec, FontRefSpec, StyleRefSpec, StyleSpec};
use crate::model::Deck;
use serde::Serialize;
use std::collections::BTreeMap;

/// A style of the Shape Styles gallery, as `deck.shapeStyles()` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ShapeStyleView {
    pub name: String,
    pub style: StyleSpec,
}

fn scheme(name: &str, mods: &[(&str, f64)]) -> ColorSpec {
    ColorSpec::Object(ColorObject {
        scheme: Some(name.to_owned()),
        mods: mods
            .iter()
            .map(|(k, v)| BTreeMap::from([((*k).to_owned(), serde_json::json!(v))]))
            .collect(),
        ..ColorObject::default()
    })
}

fn reference(index: u32, color: ColorSpec) -> StyleRefSpec {
    StyleRefSpec {
        index,
        color: Some(color),
    }
}

/// The 42 theme styles of the Shape Styles gallery: dark 1 and the six accents, in six rows.
pub fn shape_styles() -> Vec<ShapeStyleView> {
    const ROWS: [&str; 6] = [
        "Colored Outline",
        "Colored Fill",
        "Light 1 Outline, Colored Fill",
        "Subtle Effect",
        "Moderate Effect",
        "Intense Effect",
    ];
    const COLUMNS: [(&str, &str); 7] = [
        ("dk1", "Dark 1"),
        ("accent1", "Accent 1"),
        ("accent2", "Accent 2"),
        ("accent3", "Accent 3"),
        ("accent4", "Accent 4"),
        ("accent5", "Accent 5"),
        ("accent6", "Accent 6"),
    ];
    let mut out = Vec::new();
    for (row, row_name) in ROWS.iter().enumerate() {
        for (c, column) in COLUMNS {
            let font = |on: &str| FontRefSpec {
                index: "minor".into(),
                color: Some(scheme(on, &[])),
            };
            let (fill, line, effect, text) = match row {
                0 => (
                    reference(1, scheme("lt1", &[])),
                    reference(2, scheme(c, &[])),
                    reference(0, scheme(c, &[])),
                    font(c),
                ),
                1 => (
                    reference(1, scheme(c, &[])),
                    reference(2, scheme(c, &[("shade", 0.5)])),
                    reference(0, scheme(c, &[])),
                    font("lt1"),
                ),
                2 => (
                    reference(1, scheme(c, &[])),
                    reference(3, scheme("lt1", &[])),
                    reference(1, scheme(c, &[])),
                    font("lt1"),
                ),
                3 => (
                    reference(1, scheme(c, &[("lumMod", 0.2), ("lumOff", 0.8)])),
                    reference(1, scheme(c, &[])),
                    reference(0, scheme(c, &[])),
                    font("dk1"),
                ),
                4 => (
                    reference(2, scheme(c, &[])),
                    reference(1, scheme(c, &[])),
                    reference(2, scheme(c, &[])),
                    font("lt1"),
                ),
                _ => (
                    reference(3, scheme(c, &[])),
                    reference(0, scheme(c, &[])),
                    reference(3, scheme(c, &[])),
                    font("lt1"),
                ),
            };
            out.push(ShapeStyleView {
                name: format!("{row_name} - {column}"),
                style: StyleSpec {
                    line: Some(line),
                    fill: Some(fill),
                    effect: Some(effect),
                    font: Some(text),
                },
            });
        }
    }
    out
}

impl Deck {
    /// The Shape Styles gallery (SLIDES-THEME-006), in gallery order.
    pub fn shape_styles(&self) -> Vec<ShapeStyleView> {
        shape_styles()
    }
}
