//! Cell styles, and the difference between leaving an attribute alone and clearing it.

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::Error;

/// The three ways an operation can address an optional property.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type = "T | null"))]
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum VerticalAlign {
    Top,
    Middle,
    Bottom,
}
pub(crate) fn normalize_color(color: &mut str) -> Result<(), Error> {
    if !valid_color(color) {
        return Err(Error::InvalidFormat("a colour must be written as #rrggbb"));
    }
    color.make_ascii_lowercase();
    Ok(())
}
pub(crate) fn valid_color(color: &str) -> bool {
    color
        .strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
}
