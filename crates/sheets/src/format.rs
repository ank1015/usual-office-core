//! Cell styles, and the difference between leaving an attribute alone and clearing it.

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::{Border, Error, Range};

/// The three ways an operation can address an optional property.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[cfg_attr(
    feature = "tsify",
    derive(tsify::Tsify),
    tsify(type_prefix = "Sheet"),
    tsify(type = "T | null")
)]
pub enum Change<T> {
    /// The property was omitted.
    #[default]
    Keep,
    /// The property was given as null.
    Clear,
    /// The property was given a value.
    Set(T),
}

impl<T> Change<T> {
    pub(crate) fn is_keep(&self) -> bool {
        matches!(self, Self::Keep)
    }

    pub(crate) fn apply_to(&self, value: &mut Option<T>)
    where
        T: Clone,
    {
        match self {
            Self::Keep => (),
            Self::Clear => *value = None,
            Self::Set(new) => *value = Some(new.clone()),
        }
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Change<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Ok(Option::<T>::deserialize(deserializer)?.map_or(Self::Clear, Self::Set))
    }
}

#[cfg(feature = "schema")]
impl<T: schemars::JsonSchema> schemars::JsonSchema for Change<T> {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        format!("Change_{}", T::schema_name()).into()
    }

    fn inline_schema() -> bool {
        true
    }

    fn json_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
        <Option<T>>::json_schema(generator)
    }
}

impl<T: Serialize> Serialize for Change<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Keep | Self::Clear => serializer.serialize_none(),
            Self::Set(value) => value.serialize(serializer),
        }
    }
}

macro_rules! attributes {
    ($($field:ident: $ty:ty),* $(,)?) => {
        /// The attributes of a cell, omitting those not set.
        #[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
        #[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct CellFormat {
            $(#[serde(skip_serializing_if = "Option::is_none")]
            pub $field: Option<$ty>,)*
        }

        /// Changes to the attributes of cells in a range.
        #[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
        #[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct FormatPatch {
            $(#[serde(default, skip_serializing_if = "Change::is_keep")]
            #[cfg_attr(feature = "tsify", tsify(optional))]
            pub $field: Change<$ty>,)*
        }

        impl CellFormat {
            pub(crate) fn is_empty(&self) -> bool {
                $(self.$field.is_none())&&*
            }
        }

        impl FormatPatch {
            pub(crate) fn is_empty(&self) -> bool {
                $(self.$field.is_keep())&&*
            }

            pub(crate) fn fill_missing(&mut self, other: &Self) {
                $(if self.$field.is_keep() { self.$field = other.$field.clone(); })*
            }

            pub(crate) fn patched(&self, old: &CellFormat) -> Option<CellFormat> {
                let mut format = old.clone();
                $(self.$field.apply_to(&mut format.$field);)*
                (!format.is_empty()).then_some(format)
            }
        }

        impl From<CellFormat> for FormatPatch {
            fn from(value: CellFormat) -> Self {
                Self { $($field: value.$field.map_or(Change::Keep, Change::Set),)* }
            }
        }
    };
}

attributes! {
    number_format: NumberFormat,
    font_family: String,
    font_family_class: u8,
    font_size: f64,
    font_outline: bool,
    font_shadow: bool,
    bold: bool,
    italic: bool,
    strikethrough: bool,
    underline: bool,
    double_underline: bool,
    baseline: Baseline,
    indent: u16,
    checkbox: bool,
    locked: bool,
    hidden: bool,
    text_color: String,
    fill_color: String,
    fill_pattern: FillPattern,
    fill_gradient: GradientFill,
    accounting_underline: bool,
    horizontal_align: HorizontalAlign,
    vertical_align: VerticalAlign,
    wrap: Wrap,
    rotation: Rotation,
    diagonal_up: Border,
    diagonal_down: Border,
}

/// A cell with at least one format attribute.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct FormattedCell {
    pub row: u32,
    pub col: u32,
    pub format: CellFormat,
}

/// A rectangle of cells with the same format attributes. A sheet's regions do not overlap.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct FormatRegion {
    pub range: Range,
    pub format: CellFormat,
}

/// A number display kind and its optional Sheets pattern.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct NumberFormat {
    pub kind: NumberFormatKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
}

macro_rules! choices {
    ($(#[doc = $doc:literal] $name:ident { $($variant:ident),+ $(,)? })+) => {$ (
        #[doc = $doc]
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
        #[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
        #[serde(rename_all = "camelCase")]
        pub enum $name { $($variant),+ }
    )+};
}

choices! {
    /// Placement of a glyph above or below its usual baseline.
    Baseline { Superscript, Subscript }
    /// How the value is displayed.
    NumberFormatKind {
        Automatic, Number, Percent, Scientific, Accounting, Financial, Currency, CurrencyRounded,
        Date, Time, DateTime, Duration, Text, Custom,
    }
    /// Placement on the horizontal axis; `fill` repeats the text, `justify` spreads it.
    HorizontalAlign { Left, Center, Right, Fill, Justify, Distributed }
    /// Placement on the vertical axis; `justify` and `distributed` spread wrapped lines.
    VerticalAlign { Top, Middle, Bottom, Justify, Distributed }
    /// Excel's fill patterns other than solid: dots or lines over the fill colour.
    PatternStyle {
        DarkGray, MediumGray, LightGray, Gray125, Gray0625, DarkHorizontal, DarkVertical,
        DarkDown, DarkUp, DarkGrid, DarkTrellis, LightHorizontal, LightVertical, LightDown,
        LightUp, LightGrid, LightTrellis,
    }
    /// How a gradient fill runs: along a line at an angle, or out from a rectangle.
    GradientKind { Linear, Path }
    /// What to do with content wider than its cell.
    Wrap { Overflow, Wrap, Clip, Shrink }
}

/// A patterned fill: lines or dots of `color` over the cell's fill colour (white without one).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct FillPattern {
    pub style: PatternStyle,
    pub color: String,
}

/// A gradient fill, as Excel keeps it. A linear one runs at `degree` (0 from left to right, 90
/// from top to bottom); a path one runs from the rectangle `left`, `right`, `top` and `bottom`
/// (fractions of the cell) out to the cell's edges.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GradientFill {
    pub kind: GradientKind,
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub degree: f64,
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub left: f64,
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub right: f64,
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub top: f64,
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bottom: f64,
    /// At least two, in order of `position` (from 0 to 1).
    pub stops: Vec<GradientStop>,
}

/// A colour of a gradient and where it is, from 0 to 1.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct GradientStop {
    pub position: f64,
    pub color: String,
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_zero(value: &f64) -> bool {
    *value == 0.0
}

/// Either a rotation in degrees or stacked letters.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum Rotation {
    Degrees(f64),
    Stacked(StackedRotation),
}

/// The stacked rotation, called `vertical` on the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum StackedRotation {
    Vertical,
}

impl FormatPatch {
    /// A fill colour given alone is a solid fill: set on cells, it replaces their pattern or
    /// gradient.
    pub(crate) fn solid_fill_replaces(&mut self) {
        if !self.fill_color.is_keep() {
            if self.fill_pattern.is_keep() {
                self.fill_pattern = Change::Clear;
            }
            if self.fill_gradient.is_keep() {
                self.fill_gradient = Change::Clear;
            }
        }
    }

    pub(crate) fn normalize(&mut self) -> Result<(), Error> {
        if matches!(self.indent, Change::Set(level) if level > 250) {
            return Err(Error::InvalidFormat("indent must be from 0 to 250 levels"));
        }
        if matches!(self.font_family_class, Change::Set(class) if class > 5) {
            return Err(Error::InvalidFormat(
                "the Excel font family class is from 0 to 5",
            ));
        }
        if let Change::Set(size) = self.font_size
            && !(1.0..=400.0).contains(&size)
        {
            return Err(Error::InvalidFormat(
                "font size must be from 1 to 400 points",
            ));
        }
        if let Change::Set(Rotation::Degrees(degrees)) = self.rotation
            && !(-90.0..=90.0).contains(&degrees)
        {
            return Err(Error::InvalidFormat(
                "rotation must be from -90 to 90 degrees or vertical",
            ));
        }
        if let Change::Set(number) = &self.number_format
            && number.kind == NumberFormatKind::Custom
            && number.pattern.is_none()
        {
            return Err(Error::InvalidFormat(
                "a custom number format needs a pattern",
            ));
        }
        for color in [&mut self.text_color, &mut self.fill_color] {
            if let Change::Set(color) = color {
                normalize_color(color)?;
            }
        }
        if let Change::Set(pattern) = &mut self.fill_pattern {
            normalize_color(&mut pattern.color)?;
        }
        if let Change::Set(gradient) = &mut self.fill_gradient {
            let fractions = [gradient.left, gradient.right, gradient.top, gradient.bottom];
            if gradient.stops.len() < 2
                || !gradient.degree.is_finite()
                || fractions.iter().any(|f| !(0.0..=1.0).contains(f))
                || gradient
                    .stops
                    .iter()
                    .any(|stop| !(0.0..=1.0).contains(&stop.position))
                || gradient
                    .stops
                    .windows(2)
                    .any(|pair| pair[0].position > pair[1].position)
            {
                return Err(Error::InvalidFormat(
                    "a gradient needs two or more stops in order, from 0 to 1",
                ));
            }
            for stop in &mut gradient.stops {
                normalize_color(&mut stop.color)?;
            }
        }
        for diagonal in [&mut self.diagonal_up, &mut self.diagonal_down] {
            if let Change::Set(border) = diagonal {
                normalize_color(&mut border.color)?;
            }
        }
        Ok(())
    }
}

pub(crate) fn normalize_color(color: &mut str) -> Result<(), Error> {
    if !color
        .strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
    {
        return Err(Error::InvalidFormat("a colour must be written as #rrggbb"));
    }
    color.make_ascii_lowercase();
    Ok(())
}

/// Checks that a workbook's default font (kept from an Excel file) sets only font attributes.
pub(crate) fn validate_default_font(format: &crate::CellFormat) -> Result<(), Error> {
    let font = crate::CellFormat {
        font_family: format.font_family.clone(),
        font_family_class: format.font_family_class,
        font_outline: format.font_outline,
        font_shadow: format.font_shadow,
        font_size: format.font_size,
        bold: format.bold,
        italic: format.italic,
        strikethrough: format.strikethrough,
        underline: format.underline,
        double_underline: format.double_underline,
        baseline: format.baseline,
        text_color: format.text_color.clone(),
        ..crate::CellFormat::default()
    };
    if &font != format {
        return Err(Error::InvalidFile(
            "the Excel default font contains non-font attributes".into(),
        ));
    }
    crate::FormatPatch::from(font).normalize()
}
