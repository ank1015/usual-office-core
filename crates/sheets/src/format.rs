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
    /// Placement on the horizontal axis.
    HorizontalAlign { Left, Center, Right }
    /// Placement on the vertical axis.
    VerticalAlign { Top, Middle, Bottom }
    /// What to do with content wider than its cell.
    Wrap { Overflow, Wrap, Clip, Shrink }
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
