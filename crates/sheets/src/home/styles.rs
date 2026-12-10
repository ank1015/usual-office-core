use serde::{Deserialize, Serialize};

use crate::{
    Border, BorderPatch, BorderStyle, Change, Error, FormatPatch, NumberFormat, NumberFormatKind,
    numfmt,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum HomeNumberFormat {
    ShortDate,
    LongDate,
    Comma,
    Fraction,
    AccountingDollar,
    AccountingPound,
    AccountingEuro,
    AccountingYuan,
    AccountingFranc,
    Zip,
    ZipPlusFour,
    Phone,
    SocialSecurity,
}

/// The ordinary workbook number format used by this preset.
pub fn home_number_format(preset: HomeNumberFormat) -> NumberFormat {
    use HomeNumberFormat as P;
    use NumberFormatKind as K;
    let symbol = match preset {
        P::AccountingDollar => "$",
        P::AccountingPound => "£",
        P::AccountingEuro => "€",
        P::AccountingYuan => "¥",
        P::AccountingFranc => "CHF",
        _ => "",
    };
    if !symbol.is_empty() {
        return NumberFormat {
            kind: K::Accounting,
            pattern: (symbol != "$").then(|| {
                numfmt::default_pattern(K::Accounting)
                    .unwrap_or_default()
                    .replace('$', symbol)
            }),
        };
    }
    let pattern = match preset {
        P::ShortDate => "M/d/yyyy",
        P::LongDate => "dddd, mmmm d, yyyy",
        P::Comma => r#"_(* #,##0.00_);_(* \(#,##0.00\);_(* "-"??_);_(@_)"#,
        P::Fraction => "# ?/?",
        P::Zip => "00000",
        P::ZipPlusFour => "00000-0000",
        P::Phone => r#""("000") "000-0000"#,
        P::SocialSecurity => "000-00-0000",
        _ => unreachable!("handled the accounting formats above"),
    };
    NumberFormat {
        kind: if matches!(preset, P::ShortDate | P::LongDate) {
            K::Date
        } else {
            K::Custom
        },
        pattern: Some(pattern.into()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum TableStyleFamily {
    Light,
    Medium,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct TableStylePreset {
    pub family: TableStyleFamily,
    pub index: u8,
}

impl TableStylePreset {
    fn limit(family: TableStyleFamily) -> u8 {
        match family {
            TableStyleFamily::Light => 21,
            TableStyleFamily::Medium => 28,
            TableStyleFamily::Dark => 11,
        }
    }

    pub(crate) fn check(self) -> Result<(), Error> {
        if (1..=Self::limit(self.family)).contains(&self.index) {
            Ok(())
        } else {
            Err(Error::InvalidTable(
                "the table style number is outside its family",
            ))
        }
    }
}

/// Table styles in gallery order.
pub fn table_style_catalog() -> Vec<TableStylePreset> {
    [
        TableStyleFamily::Light,
        TableStyleFamily::Medium,
        TableStyleFamily::Dark,
    ]
    .into_iter()
    .flat_map(|family| {
        (1..=TableStylePreset::limit(family)).map(move |index| TableStylePreset { family, index })
    })
    .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct ThemeColor {
    pub name: String,
    pub color: String,
    pub shades: Vec<String>,
}

const THEME: [(&str, &str, [i32; 5]); 10] = [
    ("White, Background 1", "#ffffff", [-5, -15, -25, -35, -50]),
    ("Black, Text 1", "#000000", [50, 35, 25, 15, 5]),
    (
        "Light Gray, Background 2",
        "#e7e6e6",
        [-10, -25, -50, -75, -90],
    ),
    ("Blue Gray, Text 2", "#44546a", [80, 60, 40, -25, -50]),
    ("Blue, Accent 1", "#4472c4", [80, 60, 40, -25, -50]),
    ("Orange, Accent 2", "#ed7d31", [80, 60, 40, -25, -50]),
    ("Gray, Accent 3", "#a5a5a5", [80, 60, 40, -25, -50]),
    ("Gold, Accent 4", "#ffc000", [80, 60, 40, -25, -50]),
    ("Blue, Accent 5", "#5b9bd5", [80, 60, 40, -25, -50]),
    ("Green, Accent 6", "#70ad47", [80, 60, 40, -25, -50]),
];

/// Colors of the default workbook theme, with their lighter and darker choices.
pub fn theme_colors() -> Vec<ThemeColor> {
    THEME
        .into_iter()
        .map(|(name, color, shades)| ThemeColor {
            name: name.into(),
            color: color.into(),
            shades: shades
                .into_iter()
                .map(|shade| tint(color, f64::from(shade) / 100.0))
                .collect(),
        })
        .collect()
}

pub(super) fn rgb(color: &str) -> [u8; 3] {
    [1, 3, 5].map(|i| u8::from_str_radix(&color[i..i + 2], 16).expect("normalized color"))
}

pub(super) fn mix_color(from: [u8; 3], to: [u8; 3], amount: f64) -> String {
    let [r, g, b] = std::array::from_fn(|i| {
        let channel = (f64::from(from[i]) * (1.0 - amount) + f64::from(to[i]) * amount).round();
        u8::try_from(channel as i32).expect("an interpolation between two RGB channels")
    });
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// A theme color made lighter (`amount` above 0) or darker (below 0), as Office does: its
/// luminance moved that fraction of the way to white or black, its hue and saturation kept.
pub(super) fn tint(color: &str, amount: f64) -> String {
    let [red, green, blue] = rgb(color).map(|c| f64::from(c) / 255.0);
    let (max, min) = (red.max(green).max(blue), red.min(green).min(blue));
    let light = f64::midpoint(max, min);
    let delta = max - min;
    // Grays have no hue; the channel that is largest picks the hue's sixth of the circle.
    let (saturation, hue) = if delta <= f64::EPSILON {
        (0.0, 0.0)
    } else {
        let hue = if red >= green && red >= blue {
            ((green - blue) / delta).rem_euclid(6.0)
        } else if green >= blue {
            (blue - red) / delta + 2.0
        } else {
            (red - green) / delta + 4.0
        };
        (delta / (1.0 - (2.0 * light - 1.0).abs()), hue)
    };
    let light = if amount >= 0.0 {
        light * (1.0 - amount) + amount
    } else {
        light * (1.0 + amount)
    };
    let chroma = (1.0 - (2.0 * light - 1.0).abs()) * saturation;
    let second = chroma * (1.0 - (hue.rem_euclid(2.0) - 1.0).abs());
    let sixth = [
        [chroma, second, 0.0],
        [second, chroma, 0.0],
        [0.0, chroma, second],
        [0.0, second, chroma],
        [second, 0.0, chroma],
        [chroma, 0.0, second],
    ];
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let channels = sixth[(hue as usize).min(5)];
    let lowest = light - chroma / 2.0;
    let [red, green, blue] = channels.map(|channel| {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let channel = ((channel + lowest) * 255.0).round().clamp(0.0, 255.0) as u8;
        channel
    });
    format!("#{red:02x}{green:02x}{blue:02x}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum CellStyle {
    Normal,
    Bad,
    Good,
    Neutral,
    Calculation,
    CheckCell,
    ExplanatoryText,
    FollowedHyperlink,
    Hyperlink,
    Input,
    LinkedCell,
    Note,
    Output,
    WarningText,
    Heading1,
    Heading2,
    Heading3,
    Heading4,
    Title,
    Total,
    Accent { accent: u8, tint: u8 },
    Comma,
    CommaZero,
    Currency,
    CurrencyZero,
    Percent,
}

const CELL_STYLE_VARIANTS: &[&str] = &[
    "normal",
    "bad",
    "good",
    "neutral",
    "calculation",
    "checkCell",
    "explanatoryText",
    "followedHyperlink",
    "hyperlink",
    "input",
    "linkedCell",
    "note",
    "output",
    "warningText",
    "heading1",
    "heading2",
    "heading3",
    "heading4",
    "title",
    "total",
    "accent",
    "comma",
    "commaZero",
    "currency",
    "currencyZero",
    "percent",
];

impl CellStyle {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        if kind == "accent" {
            return usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "accent" => accent: u8, req "tint" => tint: u8 },
                Self::Accent { accent, tint }
            );
        }
        let unit = match kind.as_str() {
            "normal" => Self::Normal,
            "bad" => Self::Bad,
            "good" => Self::Good,
            "neutral" => Self::Neutral,
            "calculation" => Self::Calculation,
            "checkCell" => Self::CheckCell,
            "explanatoryText" => Self::ExplanatoryText,
            "followedHyperlink" => Self::FollowedHyperlink,
            "hyperlink" => Self::Hyperlink,
            "input" => Self::Input,
            "linkedCell" => Self::LinkedCell,
            "note" => Self::Note,
            "output" => Self::Output,
            "warningText" => Self::WarningText,
            "heading1" => Self::Heading1,
            "heading2" => Self::Heading2,
            "heading3" => Self::Heading3,
            "heading4" => Self::Heading4,
            "title" => Self::Title,
            "total" => Self::Total,
            "comma" => Self::Comma,
            "commaZero" => Self::CommaZero,
            "currency" => Self::Currency,
            "currencyZero" => Self::CurrencyZero,
            "percent" => Self::Percent,
            other => {
                return Err(serde::de::Error::unknown_variant(
                    other,
                    CELL_STYLE_VARIANTS,
                ));
            }
        };
        usual_base::de_map!(obj, Self, deny("type"), {}, unit)
    }
}

impl<'de> Deserialize<'de> for CellStyle {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// Available named styles in gallery order.
pub fn cell_style_catalog() -> Vec<CellStyle> {
    use CellStyle as S;
    let mut styles = vec![
        S::Normal,
        S::Bad,
        S::Good,
        S::Neutral,
        S::Calculation,
        S::CheckCell,
        S::ExplanatoryText,
        S::FollowedHyperlink,
        S::Hyperlink,
        S::Input,
        S::LinkedCell,
        S::Note,
        S::Output,
        S::WarningText,
        S::Heading1,
        S::Heading2,
        S::Heading3,
        S::Heading4,
        S::Title,
        S::Total,
    ];
    for tint in [20, 40, 60, 100] {
        styles.extend((1..=6).map(|accent| S::Accent { accent, tint }));
    }
    styles.extend([
        S::Comma,
        S::CommaZero,
        S::Currency,
        S::CurrencyZero,
        S::Percent,
    ]);
    styles
}

/// The fill and text of a themed cell style: "20% - Accent1" is the accent 80% lighter; 60%
/// and the accent itself take white text.
fn accent_colors(accent: u8, strength: u8) -> Result<(Change<String>, Change<String>), Error> {
    if !(1..=6).contains(&accent) || ![20, 40, 60, 100].contains(&strength) {
        return Err(Error::InvalidFormat(
            "an accent needs a theme color and tint from the catalog",
        ));
    }
    let base = THEME[usize::from(accent) + 3].1;
    let text = if strength >= 60 { "#ffffff" } else { "#000000" };
    Ok((
        Change::Set(tint(base, 1.0 - f64::from(strength) / 100.0)),
        Change::Set(text.to_owned()),
    ))
}

/// Which of a cell's edges a style draws: in a range, every cell's.
enum Edges {
    All(BorderStyle, &'static str),
    Bottom(BorderStyle, String),
    /// A thin top and a double bottom, as Total has.
    TopAndDoubleBottom(&'static str),
}

impl Edges {
    fn patch(self) -> BorderPatch {
        let line = |style, color: &str| {
            Change::Set(Border {
                weight: None,
                style,
                color: color.to_owned(),
            })
        };
        match self {
            Self::All(style, color) => BorderPatch {
                top: line(style, color),
                bottom: line(style, color),
                left: line(style, color),
                right: line(style, color),
                inner_horizontal: line(style, color),
                inner_vertical: line(style, color),
            },
            Self::Bottom(style, color) => BorderPatch {
                bottom: line(style, &color),
                inner_horizontal: line(style, &color),
                ..BorderPatch::default()
            },
            Self::TopAndDoubleBottom(color) => BorderPatch {
                top: line(BorderStyle::Solid, color),
                bottom: line(BorderStyle::Double, color),
                inner_horizontal: line(BorderStyle::Double, color),
                ..BorderPatch::default()
            },
        }
    }
}

impl CellStyle {
    /// The style's direct format and borders, as Excel's built-in styles of the Office theme
    /// have them. Attributes a style does not include are left as they are.
    pub(super) fn patch(self) -> Result<(FormatPatch, BorderPatch), Error> {
        use CellStyle as S;
        let mut patch = FormatPatch::default();
        let set = |color: &str| Change::Set(color.to_owned());
        let accent1 = THEME[4].1;
        let edges = match self {
            S::Normal => None,
            S::Bad | S::Good | S::Neutral => {
                let (fill, text) = match self {
                    S::Bad => ("#ffc7ce", "#9c0006"),
                    S::Good => ("#c6efce", "#006100"),
                    _ => ("#ffeb9c", "#9c5700"),
                };
                patch.fill_color = set(fill);
                patch.text_color = set(text);
                None
            }
            S::Calculation => {
                patch.bold = Change::Set(true);
                patch.fill_color = set("#f2f2f2");
                patch.text_color = set("#fa7d00");
                Some(Edges::All(BorderStyle::Solid, "#7f7f7f"))
            }
            S::CheckCell => {
                patch.bold = Change::Set(true);
                patch.fill_color = set("#a5a5a5");
                patch.text_color = set("#ffffff");
                Some(Edges::All(BorderStyle::Double, "#3f3f3f"))
            }
            S::Hyperlink | S::FollowedHyperlink => {
                patch.text_color = set(if self == S::Hyperlink {
                    "#0563c1"
                } else {
                    "#954f72"
                });
                patch.underline = Change::Set(true);
                None
            }
            S::Input => {
                patch.fill_color = set("#ffcc99");
                patch.text_color = set("#3f3f76");
                Some(Edges::All(BorderStyle::Solid, "#7f7f7f"))
            }
            S::Note => {
                patch.fill_color = set("#ffffcc");
                Some(Edges::All(BorderStyle::Solid, "#b2b2b2"))
            }
            S::Output => {
                patch.bold = Change::Set(true);
                patch.fill_color = set("#f2f2f2");
                patch.text_color = set("#3f3f3f");
                Some(Edges::All(BorderStyle::Solid, "#3f3f3f"))
            }
            S::WarningText => {
                patch.text_color = set("#ff0000");
                None
            }
            S::ExplanatoryText => {
                patch.text_color = set("#7f7f7f");
                patch.italic = Change::Set(true);
                None
            }
            S::LinkedCell => {
                patch.text_color = set("#fa7d00");
                Some(Edges::Bottom(BorderStyle::Double, "#ff8001".into()))
            }
            S::Title => {
                patch.font_family = set("Calibri Light");
                patch.font_size = Change::Set(18.0);
                patch.text_color = set(THEME[3].1);
                None
            }
            S::Heading1 | S::Heading2 | S::Heading3 | S::Heading4 => self.heading(&mut patch),
            S::Total => {
                patch.bold = Change::Set(true);
                patch.text_color = set("#000000");
                Some(Edges::TopAndDoubleBottom(accent1))
            }
            S::Accent {
                accent,
                tint: strength,
            } => {
                (patch.fill_color, patch.text_color) = accent_colors(accent, strength)?;
                None
            }
            S::Comma | S::CommaZero | S::Currency | S::CurrencyZero | S::Percent => {
                patch.number_format = Change::Set(self.number_format());
                None
            }
        };
        Ok((patch, edges.map_or_else(BorderPatch::default, Edges::patch)))
    }

    fn heading(self, patch: &mut FormatPatch) -> Option<Edges> {
        use CellStyle as S;
        patch.bold = Change::Set(true);
        patch.font_size = Change::Set(match self {
            S::Heading1 => 15.0,
            S::Heading2 => 13.0,
            _ => 11.0,
        });
        patch.text_color = Change::Set(THEME[3].1.into());
        let accent = THEME[4].1;
        match self {
            S::Heading1 => Some(Edges::Bottom(BorderStyle::SolidThick, accent.into())),
            S::Heading2 => Some(Edges::Bottom(BorderStyle::SolidThick, tint(accent, 0.5))),
            S::Heading3 => Some(Edges::Bottom(BorderStyle::SolidMedium, tint(accent, 0.4))),
            _ => None,
        }
    }

    /// The number format of a style of the Number Format group.
    fn number_format(self) -> NumberFormat {
        use CellStyle as S;
        let pattern = match self {
            S::Comma => r#"_(* #,##0.00_);_(* \(#,##0.00\);_(* "-"??_);_(@_)"#,
            S::CommaZero => r#"_(* #,##0_);_(* \(#,##0\);_(* "-"_);_(@_)"#,
            S::Currency => r#"_("$"* #,##0.00_);_("$"* \(#,##0.00\);_("$"* "-"??_);_(@_)"#,
            S::CurrencyZero => r#"_("$"* #,##0_);_("$"* \(#,##0\);_("$"* "-"_);_(@_)"#,
            _ => "0%",
        };
        NumberFormat {
            kind: if self == S::Percent {
                NumberFormatKind::Percent
            } else {
                NumberFormatKind::Custom
            },
            pattern: Some(pattern.into()),
        }
    }
}
