//! The engine's own themes (SLIDES-THEME-007) and the theme's shape styles (SLIDES-THEME-006).
//! The themes are designed for Usual Office: colour schemes and font pairs, each with up to four
//! variants, drawn on the Usual theme's masters and layouts.

use crate::api::{ColorObject, ColorSpec, FontRefSpec, StyleRefSpec, StyleSpec};
use crate::model::Deck;
use serde::Serialize;
use std::collections::BTreeMap;

/// A variant of a built-in theme: its colours, and whether it is dark (text light on dark).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ThemeVariant {
    pub name: String,
    pub dark: bool,
    /// The twelve scheme colours, `dk1` to `folHlink`, as `#rrggbb`.
    pub colors: Vec<(String, String)>,
}

/// A built-in theme, as `Deck.themesAvailable()` lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct BuiltInTheme {
    pub id: String,
    pub name: String,
    pub major_font: String,
    pub minor_font: String,
    pub variants: Vec<ThemeVariant>,
}

/// A style of the Shape Styles gallery, as `deck.shapeStyles()` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ShapeStyleView {
    pub name: String,
    pub style: StyleSpec,
}

type Colors = [&'static str; 10];

/// `(name, dark, [dk2, lt2, accent1..6, hlink, folHlink])`.
type Variant = (&'static str, bool, Colors);

const THEMES: &[(&str, &str, &str, &str, &[Variant])] = &[
    (
        "usual",
        "Usual",
        "Calibri Light",
        "Calibri",
        &[
            (
                "Usual",
                false,
                [
                    "1F2A44", "EEF1F4", "2F6FB0", "E07A3F", "3E9C6E", "8A5CC2", "D4A72C", "C2475A",
                    "1F6FD1", "7A4E9E",
                ],
            ),
            (
                "Slate",
                true,
                [
                    "1B2230", "E6EAF0", "5B9BE6", "F2995E", "5CC48F", "A98BE0", "E8C04F", "E06B7E",
                    "7DB4F5", "B69AD9",
                ],
            ),
            (
                "Coast",
                false,
                [
                    "16384A", "E8F1F2", "1C7C8C", "2FA4A9", "7CC5B8", "E3B04B", "D9744A", "5E6E8C",
                    "1A6E9E", "6D5A8E",
                ],
            ),
            (
                "Ember",
                false,
                [
                    "3A1F1A", "F6EEE8", "C4462F", "E8893A", "F0C24B", "7A9A3A", "4F7C8F", "8C5A7A",
                    "B5442B", "7D4E6E",
                ],
            ),
        ],
    ),
    (
        "ledger",
        "Ledger",
        "Cambria",
        "Calibri",
        &[
            (
                "Ledger",
                false,
                [
                    "2B2A26", "F3EFE6", "8C2F39", "C7883A", "4E6E58", "3F5873", "A3794A", "6B5B7A",
                    "3F5873", "7A5C46",
                ],
            ),
            (
                "Ink",
                true,
                [
                    "1E1D1A", "ECE6DA", "D46A73", "E2AE63", "86AE8F", "7F9CC0", "CFA474", "A592B8",
                    "9AB6D8", "C9A98A",
                ],
            ),
            (
                "Sage",
                false,
                [
                    "2F3A33", "EEF2EC", "5E7F64", "A3B18A", "C9A66B", "7D8C9C", "B5745C", "4F6470",
                    "3F6B5A", "7A6A55",
                ],
            ),
            (
                "Rose",
                false,
                [
                    "3B2A30", "F6EEF0", "A34E64", "D78C8C", "E1B98E", "6F8FA6", "8C7BA8", "5E8C7A",
                    "8C3F55", "6E5A80",
                ],
            ),
        ],
    ),
    (
        "grid",
        "Grid",
        "Arial",
        "Arial",
        &[
            (
                "Grid",
                false,
                [
                    "111111", "F2F2F2", "0057B8", "E4002B", "FFB000", "00A86B", "7A3DB8", "00A3C7",
                    "0057B8", "7A3DB8",
                ],
            ),
            (
                "Night",
                true,
                [
                    "0B0B0B", "E5E5E5", "4C9AFF", "FF5A6E", "FFC94D", "3DDB9A", "B184F0", "45D4F0",
                    "4C9AFF", "B184F0",
                ],
            ),
            (
                "Mono",
                false,
                [
                    "262626", "EDEDED", "404040", "737373", "A6A6A6", "E4002B", "595959", "8C8C8C",
                    "0057B8", "595959",
                ],
            ),
            (
                "Pastel",
                false,
                [
                    "2E3440", "F5F7FA", "7FA7D9", "F29CA3", "F6CF7A", "8DD3B5", "B9A3E3", "86CFE0",
                    "3D6FB0", "8467B5",
                ],
            ),
        ],
    ),
    (
        "press",
        "Press",
        "Georgia",
        "Georgia",
        &[
            (
                "Press",
                false,
                [
                    "1A1A1A", "F4F1EA", "B22222", "1F4E79", "C9A227", "2E7D5B", "6B4C9A", "8A8A8A",
                    "1F4E79", "6B4C9A",
                ],
            ),
            (
                "Evening",
                true,
                [
                    "141414", "E8E2D4", "E0605A", "6FA3D6", "E6C65A", "66B894", "A58BD1", "B5B5B5",
                    "6FA3D6", "A58BD1",
                ],
            ),
            (
                "Sepia",
                false,
                [
                    "3B2F22", "F3EADB", "8B5A2B", "B08950", "6E7F4F", "5B6E8C", "9C4F3F", "7F6A55",
                    "5B6E8C", "7F5A6E",
                ],
            ),
            (
                "Harbour",
                false,
                [
                    "0F2238", "EAF0F6", "1F4E79", "3E7CB1", "8FB8DE", "C9A227", "B22222", "5C6F82",
                    "1F4E79", "5C4E8A",
                ],
            ),
        ],
    ),
    (
        "studio",
        "Studio",
        "Segoe UI Light",
        "Segoe UI",
        &[
            (
                "Studio",
                false,
                [
                    "24303A", "EDF2F5", "0078D4", "00B294", "FFB900", "E74856", "8764B8", "00B7C3",
                    "0067B8", "8764B8",
                ],
            ),
            (
                "Dark",
                true,
                [
                    "1B1F24", "E3E8EC", "4CA6FF", "3DDCBF", "FFD15C", "FF7A85", "B49AE0", "4DD9E3",
                    "4CA6FF", "B49AE0",
                ],
            ),
            (
                "Warm",
                false,
                [
                    "33261F", "F7F0EA", "D35230", "F2A33A", "6A9C4A", "3C7FA8", "A3537A", "8A7B6C",
                    "3C7FA8", "A3537A",
                ],
            ),
            (
                "Calm",
                false,
                [
                    "223038", "EEF3F2", "3E8E8C", "6AA9C9", "A8C686", "E0B266", "B07C9E", "7A8B99",
                    "2F6F8F", "7A5C8C",
                ],
            ),
        ],
    ),
    (
        "night",
        "Night",
        "Calibri Light",
        "Calibri",
        &[
            (
                "Night",
                true,
                [
                    "0F1724", "DCE3EC", "4FA3FF", "FF8A4C", "4CD49A", "C08BFF", "FFD04C", "FF6B8A",
                    "7FBFFF", "C9A6FF",
                ],
            ),
            (
                "Plum",
                true,
                [
                    "1E1326", "EADFF0", "C48BFF", "FF8FB8", "FFC26B", "7FD6C2", "8FB2FF", "E86B6B",
                    "C9A6FF", "FF8FB8",
                ],
            ),
            (
                "Forest",
                true,
                [
                    "0F1F18", "DDEBE3", "5CD18F", "A6E06B", "FFCF5C", "5CC2E0", "E08F5C", "B39CE0",
                    "8FE0B5", "B39CE0",
                ],
            ),
            (
                "Steel",
                true,
                [
                    "1A1F26", "E1E5EA", "8FA9C9", "C9A98F", "A9C98F", "C98FA9", "8FC9C2", "C2B38F",
                    "A9C2E0", "C2A9E0",
                ],
            ),
        ],
    ),
];

const NAMES: [&str; 10] = [
    "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink",
    "folHlink",
];

/// Every built-in theme with its variants.
pub fn themes_available() -> Vec<BuiltInTheme> {
    THEMES
        .iter()
        .map(|(id, name, major, minor, variants)| BuiltInTheme {
            id: (*id).to_owned(),
            name: (*name).to_owned(),
            major_font: (*major).to_owned(),
            minor_font: (*minor).to_owned(),
            variants: variants
                .iter()
                .map(|(name, dark, colors)| ThemeVariant {
                    name: (*name).to_owned(),
                    dark: *dark,
                    // A dark variant's background (dark 1) is its own dark colour, not black.
                    colors: [
                        ("dk1", if *dark { colors[0] } else { "000000" }),
                        ("lt1", "FFFFFF"),
                    ]
                    .into_iter()
                    .chain(NAMES.iter().copied().zip(colors.iter().copied()))
                    .map(|(n, c)| (n.to_owned(), format!("#{}", c.to_ascii_lowercase())))
                    .collect(),
                })
                .collect(),
        })
        .collect()
}

/// A built-in theme by id.
pub fn built_in(id: &str) -> Option<BuiltInTheme> {
    themes_available().into_iter().find(|t| t.id == id)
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
    /// The engine's built-in themes (SLIDES-THEME-007).
    pub fn themes_available() -> Vec<BuiltInTheme> {
        themes_available()
    }

    /// The Shape Styles gallery (SLIDES-THEME-006), in gallery order.
    pub fn shape_styles(&self) -> Vec<ShapeStyleView> {
        shape_styles()
    }
}
