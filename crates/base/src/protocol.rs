//! Shared protocol and domain types across all Usual Office engines:
//! `Author`/`AuthorKind`, `Time`, `Change<T>`, `Border`/`BorderStyle`/`BorderEdge`/`BorderLines`,
//! `Comment`, and unified typed Data Links (`LinkReference`, `LinkValue`, `LinkError`, etc.).

use std::fmt;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::validate::utf16_len;
use crate::{Error, Result};

/// A person or an agent. Shared across canvas, slides, and book change envelopes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Author {
    pub id: String,
    pub kind: AuthorKind,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "lowercase")]
pub enum AuthorKind {
    #[default]
    Person,
    Agent,
}

impl Author {
    /// Checks author `id` (1..=128 UTF-16) and `name` (1..=100 UTF-16).
    ///
    /// # Errors
    ///
    /// Returns `invalid_value` when `id` or `name` is out of range.
    pub fn check(&self) -> Result<()> {
        let id = utf16_len(&self.id);
        if !(1..=128).contains(&id) {
            return Err(Error::invalid("an author's id is 1 to 128 characters"));
        }
        let name = utf16_len(&self.name);
        if !(1..=100).contains(&name) {
            return Err(Error::invalid("an author's name is 1 to 100 characters"));
        }
        Ok(())
    }

    /// Whether two authors are the same identity (by `id` and `kind`).
    pub fn same(&self, other: &Author) -> bool {
        self.id == other.id && self.kind == other.kind
    }
}

/// A boundary-supplied instant with its local UTC offset in minutes (replaces `book::Time` and
/// `sheets::Clock`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Time {
    /// Milliseconds since 1970-01-01 UTC, as JavaScript's `Date.now()`.
    pub unix_ms: f64,
    /// Local offset from UTC in minutes (`-new Date().getTimezoneOffset()`).
    pub utc_offset_minutes: f64,
}

impl Time {
    /// Validates `unix_ms` (whole, >= 0) and `utc_offset_minutes` (whole, -840..=840).
    ///
    /// # Errors
    ///
    /// Returns `invalid_value` when either component is invalid.
    pub fn check(self) -> Result<()> {
        let whole = |v: f64| v.is_finite() && v.fract() == 0.0;
        if !whole(self.unix_ms) || self.unix_ms < 0.0 {
            return Err(Error::invalid(
                "A change's time is a whole number of milliseconds since 1970.",
            ));
        }
        if !whole(self.utc_offset_minutes) || self.utc_offset_minutes.abs() > 840.0 {
            return Err(Error::invalid(
                "A change's UTC offset is a whole number of minutes from -840 to 840.",
            ));
        }
        Ok(())
    }

    /// Excel serial number (days since 1899-12-30), local time.
    pub fn serial(self) -> f64 {
        self.unix_ms / 86_400_000.0 + self.utc_offset_minutes / 1440.0 + 25_569.0
    }

    /// Local whole-day Excel serial number.
    pub fn day(self) -> f64 {
        self.serial().floor()
    }
}

/// The three ways a patch operation can address an optional property.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type = "T | null"))]
pub enum Change<T> {
    /// The property was omitted.
    #[default]
    Keep,
    /// The property was explicitly cleared (`null`).
    Clear,
    /// The property was given a new value.
    Set(T),
}

impl<T> Change<T> {
    pub fn is_keep(&self) -> bool {
        matches!(self, Self::Keep)
    }

    pub fn apply_to(&self, value: &mut Option<T>)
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
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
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
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        match self {
            Self::Keep | Self::Clear => serializer.serialize_none(),
            Self::Set(value) => value.serialize(serializer),
        }
    }
}

/// A stroke on a cell edge, shared between documents and spreadsheets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Border {
    /// Line weight in eighths of a point, as stored in Word.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub weight: Option<u16>,
    pub style: BorderStyle,
    pub color: String,
}

/// Stroke styles supported on a cell edge (superset covering both Word and Excel).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum BorderStyle {
    Hairline,
    Solid,
    SolidMedium,
    SolidThick,
    Dashed,
    Dotted,
    Double,
    MediumDashed,
    DashDot,
    MediumDashDot,
    DashDotDot,
    MediumDashDotDot,
    SlantDashDot,
}

impl BorderStyle {
    /// Precedence weight when Excel merges two lines on a shared edge.
    pub fn excel_weight(self) -> u8 {
        match self {
            Self::Hairline => 0,
            Self::Dotted => 1,
            Self::DashDotDot => 2,
            Self::DashDot => 3,
            Self::Dashed => 4,
            Self::Solid => 5,
            Self::MediumDashDotDot => 6,
            Self::SlantDashDot => 7,
            Self::MediumDashDot => 8,
            Self::MediumDashed => 9,
            Self::SolidMedium => 10,
            Self::SolidThick => 11,
            Self::Double => 12,
        }
    }
}

/// One marked line segment along the top or left edge at `(row, col)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderEdge {
    pub row: u32,
    pub col: u32,
    pub border: Border,
}

/// Marked horizontal and vertical edges, each ordered by row then column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderLines {
    pub horizontal: Vec<BorderEdge>,
    pub vertical: Vec<BorderEdge>,
}

/// One message of a comment thread (shared by documents and spreadsheets).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Comment {
    pub id: String,
    pub author: String,
    pub text: String,
    pub at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub edited_at: Option<f64>,
}

/// Where a data link points: `file` the workbook, `part` the document/sheet/canvas, `at` the
/// anchor or range, and `shown` its display text (`LINK-REF-001`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct LinkReference {
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub part: Option<String>,
    pub at: LinkAddress,
    pub shown: String,
}

impl LinkReference {
    /// Checks non-empty `file` and `at` (`LINK-REF-001`).
    ///
    /// # Errors
    ///
    /// Returns `invalid_value` when required fields are empty.
    pub fn check(&self) -> Result<()> {
        if self.file.is_empty() {
            return Err(Error::invalid(
                "a link's reference: file is the workbook's id",
            ));
        }
        match &self.at {
            LinkAddress::Anchor { anchor } if !anchor.is_empty() => Ok(()),
            LinkAddress::Range { range } if !range.is_empty() => Ok(()),
            _ => Err(Error::invalid(
                "a link's reference: at is { anchor } or { range }",
            )),
        }
    }
}

/// An anchor's ID, or an address in the part's own form (`B4:D20`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum LinkAddress {
    Anchor { anchor: String },
    Range { range: String },
}

impl<'de> Deserialize<'de> for LinkAddress {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = LinkAddress;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("{ anchor } or { range }")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> std::result::Result<Self::Value, A::Error> {
                let mut anchor: Option<String> = None;
                let mut range: Option<String> = None;
                while let Some(k) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                    match k.as_ref() {
                        "anchor" => anchor = Some(map.next_value()?),
                        "range" => range = Some(map.next_value()?),
                        _ => {
                            let _ = map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                if let Some(anchor) = anchor {
                    Ok(LinkAddress::Anchor { anchor })
                } else if let Some(range) = range {
                    Ok(LinkAddress::Range { range })
                } else {
                    Err(serde::de::Error::custom(
                        "data did not match any variant of untagged enum LinkAddress",
                    ))
                }
            }
        }
        d.deserialize_map(V)
    }
}

/// One scalar value carried by a data link.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum LinkScalar {
    Number(f64),
    String(String),
    Boolean(bool),
}

impl<'de> Deserialize<'de> for LinkScalar {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl serde::de::Visitor<'_> for V {
            type Value = LinkScalar;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a number, string, or boolean")
            }
            fn visit_bool<E: serde::de::Error>(
                self,
                v: bool,
            ) -> std::result::Result<Self::Value, E> {
                Ok(LinkScalar::Boolean(v))
            }
            #[allow(clippy::cast_precision_loss)]
            fn visit_i64<E: serde::de::Error>(self, v: i64) -> std::result::Result<Self::Value, E> {
                Ok(LinkScalar::Number(v as f64))
            }
            #[allow(clippy::cast_precision_loss)]
            fn visit_u64<E: serde::de::Error>(self, v: u64) -> std::result::Result<Self::Value, E> {
                Ok(LinkScalar::Number(v as f64))
            }
            fn visit_f64<E: serde::de::Error>(self, v: f64) -> std::result::Result<Self::Value, E> {
                Ok(LinkScalar::Number(v))
            }
            fn visit_str<E: serde::de::Error>(
                self,
                v: &str,
            ) -> std::result::Result<Self::Value, E> {
                Ok(LinkScalar::String(v.to_owned()))
            }
            fn visit_string<E: serde::de::Error>(
                self,
                v: String,
            ) -> std::result::Result<Self::Value, E> {
                Ok(LinkScalar::String(v))
            }
        }
        d.deserialize_any(V)
    }
}

/// What resolving a data link yields (`LINK-VALUE-001`, plus canvas `picture`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LinkValue {
    Text {
        paragraphs: Vec<LinkParagraph>,
    },
    Value {
        value: LinkScalar,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        format: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        text: Option<String>,
    },
    Table {
        /// Whether `columns` are the source's own header row rather than generated names
        /// (`Column 1`, ...).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        header: Option<bool>,
        columns: Vec<LinkColumn>,
        rows: Vec<Vec<LinkCell>>,
    },
    Picture {
        format: String,
        #[serde(default)]
        width: u32,
        #[serde(default)]
        height: u32,
        asset: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        alt: Option<String>,
    },
}

const LINK_VALUE_VARIANTS: &[&str] = &["text", "value", "table", "picture"];

impl LinkValue {
    fn from_json_str(raw: &str) -> std::result::Result<Self, serde_json::Error> {
        let obj = crate::de::scan_object(raw)?;
        let kind = obj.kind().ok_or_else(|| crate::de::missing_field("type"))?;
        match kind.as_str() {
            "text" => crate::de_map!(
                obj,
                Self,
                allow,
                { req "paragraphs" => paragraphs: Vec<LinkParagraph> },
                Self::Text { paragraphs }
            ),
            "value" => crate::de_map!(
                obj,
                Self,
                allow,
                {
                    req "value" => value: LinkScalar,
                    opt "format" => format: String,
                    opt "text" => text: String
                },
                Self::Value {
                    value,
                    format,
                    text
                }
            ),
            "table" => crate::de_map!(
                obj,
                Self,
                allow,
                {
                    opt "header" => header: bool,
                    req "columns" => columns: Vec<LinkColumn>,
                    req "rows" => rows: Vec<Vec<LinkCell>>
                },
                Self::Table {
                    header,
                    columns,
                    rows
                }
            ),
            "picture" => crate::de_map!(
                obj,
                Self,
                allow,
                {
                    req "format" => format: String,
                    def "width" => width: u32,
                    def "height" => height: u32,
                    req "asset" => asset: String,
                    opt "alt" => alt: String
                },
                Self::Picture {
                    format,
                    width,
                    height,
                    asset,
                    alt
                }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                LINK_VALUE_VARIANTS,
            )),
        }
    }
}

impl<'de> Deserialize<'de> for LinkValue {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        crate::de::from_raw(d, Self::from_json_str)
    }
}

impl LinkValue {
    /// Whether a table's column names are a header row to show (`LINK-VALUE-001`).
    #[must_use]
    pub fn header(&self) -> bool {
        match self {
            Self::Table {
                header: Some(header),
                ..
            } => *header,
            Self::Table { columns, .. } => !generated_columns(columns),
            _ => false,
        }
    }
}

fn generated_columns(columns: &[LinkColumn]) -> bool {
    columns
        .iter()
        .enumerate()
        .all(|(i, c)| c.name == format!("Column {}", i + 1))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkParagraph {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkColumn {
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkCell {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub value: Option<LinkScalar>,
}

/// Why a data link could not be resolved (`LINK-ERROR-001`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum LinkError {
    MissingFile,
    MissingAddress,
    NoAccess,
    WrongKind,
    Cycle,
}

/// Last resolved state of a data link (shared between document links and sheet data links).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct LinkState {
    pub link: LinkReference,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cached: Option<LinkValue>,
    pub checked: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub error: Option<LinkError>,
}

impl LinkState {
    /// Display text for an inline link run, falling back to `link.shown`.
    #[must_use]
    pub fn display(&self) -> String {
        if self.error == Some(LinkError::WrongKind) {
            return self.link.shown.clone();
        }
        match &self.cached {
            Some(LinkValue::Text { paragraphs }) => paragraphs
                .iter()
                .map(|p| p.text.as_str())
                .collect::<Vec<_>>()
                .join("\u{2028}"),
            Some(LinkValue::Value {
                text: Some(text), ..
            }) => text.clone(),
            Some(LinkValue::Value { value, .. }) => match value {
                LinkScalar::String(v) => v.clone(),
                LinkScalar::Boolean(v) => v.to_string(),
                LinkScalar::Number(v) => v.to_string(),
            },
            _ => self.link.shown.clone(),
        }
    }
}
