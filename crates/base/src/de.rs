//! Single-pass zero-buffering JSON object deserialization for tagged operations.
//!
//! Scans a JSON object ONCE into borrowed `(key, &RawValue)` pairs via a single shared
//! `Deserializer::deserialize_map` instantiation, avoiding both serde's `#[serde(tag = "type")]`
//! `Content` buffering and per-operation `Visitor` / `deserialize_map` monomorphization.

use std::borrow::Cow;
use std::fmt;

use serde::Deserializer as _;
use serde::de::{DeserializeOwned, MapAccess, Visitor};
use serde_json::value::RawValue;

use crate::sort::sort_by;

/// A scanned JSON object's raw text and its `(key, raw_value)` entries.
#[derive(Debug)]
pub struct RawObj<'de> {
    pub raw: &'de str,
    pub fields: Vec<(Cow<'de, str>, &'de RawValue)>,
}

impl RawObj<'_> {
    /// Returns the string `"type"` field, or `None` when absent or not a JSON string.
    pub fn kind(&self) -> Option<String> {
        let mut out = None;
        for (k, v) in &self.fields {
            if k == "type" {
                out = serde_json::from_str::<String>(v.get()).ok();
            }
        }
        out
    }
}

/// Scans a JSON object once into borrowed `(key, &RawValue)` entries.
///
/// # Errors
///
/// Returns any JSON syntax error or if the input is not a JSON object.
pub fn scan_object(raw: &str) -> Result<RawObj<'_>, serde_json::Error> {
    struct ObjVisitor;
    impl<'de> Visitor<'de> for ObjVisitor {
        type Value = Vec<(Cow<'de, str>, &'de RawValue)>;
        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("a JSON object")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut out = Vec::with_capacity(map.size_hint().unwrap_or(6));
            while let Some((k, v)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
                out.push((k, v));
            }
            Ok(out)
        }
    }
    let mut d = serde_json::Deserializer::from_str(raw);
    let fields = d.deserialize_map(ObjVisitor)?;
    d.end()?;
    Ok(RawObj { raw, fields })
}

/// A scanned object's entries in key order (one sort for every operation's reader).
#[inline(never)]
pub fn sorted<'a, 'de>(obj: &'a RawObj<'de>) -> Vec<&'a (Cow<'de, str>, &'de RawValue)> {
    let mut out: Vec<_> = obj.fields.iter().collect();
    sort_by(&mut out, |a, b| a.0.cmp(&b.0));
    out
}

/// Deserializes a single field from a raw JSON value.
///
/// # Errors
///
/// Returns any deserialization error from `T`.
#[inline]
pub fn field<T: DeserializeOwned>(raw: &RawValue) -> Result<T, serde_json::Error> {
    serde_json::from_str(raw.get())
}

/// Deserializes an optional field, treating JSON `null` as `None`.
///
/// # Errors
///
/// Returns any deserialization error from `T`.
#[inline]
pub fn opt_field<T: DeserializeOwned>(raw: &RawValue) -> Result<Option<T>, serde_json::Error> {
    let s = raw.get();
    if s == "null" {
        Ok(None)
    } else {
        serde_json::from_str(s).map(Some)
    }
}

#[inline]
pub fn missing_field(name: &'static str) -> serde_json::Error {
    serde::de::Error::missing_field(name)
}

#[inline]
pub fn unknown_field(name: &str, expected: &'static [&'static str]) -> serde_json::Error {
    serde::de::Error::unknown_field(name, expected)
}

#[inline]
pub fn duplicate_field(name: &'static str) -> serde_json::Error {
    serde::de::Error::duplicate_field(name)
}

#[inline]
pub fn custom_err<E: fmt::Display>(e: E) -> serde_json::Error {
    serde::de::Error::custom(e)
}

/// Deserializes a scanned [`RawObj`] into an enum variant without `#[serde(tag)]` buffering
/// or per-variant `Visitor` monomorphization.
///
/// Field specs:
/// - `req "key" => ident: Type` (required; `missing_field("key")` if absent)
/// - `req_alias "key" | "alias" => ident: Type` (required with alias)
/// - `opt "key" => ident: Type` (`Option<Type>`, absent or `null` -> `None`)
/// - `def "key" => ident: Type` (`Default::default()` when absent)
/// - `opt_null "key" => ident: Type` (`Option<Option<Type>>`: absent -> `None`, `null` -> `Some(None)`)
/// - `raw "key" => ident: Type, |s| expr` (parses field directly from raw JSON `&str`)
#[macro_export]
macro_rules! de_map {
    ($obj:expr, $ret:ty, $deny:tt, { $($spec:tt)* }, $build:expr) => {{
        #[allow(dead_code)]
        const FIELDS: &[&str] = &$crate::de_map_keys!(@acc [] $($spec)*);
        $crate::de_map_init!($($spec)*);
        $crate::de_map_aliases!($obj, $($spec)*);
        for (key, val) in $crate::de::sorted(&$obj) {
            $crate::de_map_match!(*val, key.as_ref(), $deny, $($spec)*);
        }
        $crate::de_map_finish!($($spec)*);
        Ok::<$ret, serde_json::Error>($build)
    }};
}

#[doc(hidden)]
#[macro_export]
macro_rules! de_map_init {
    () => {};
    (req $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        let mut $f: Option<$t> = None;
        $($crate::de_map_init!($($rest)*);)?
    };
    (req_alias $k:literal | $a:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        let mut $f: Option<$t> = None;
        $($crate::de_map_init!($($rest)*);)?
    };
    (opt $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        let mut $f: Option<$t> = None;
        $($crate::de_map_init!($($rest)*);)?
    };
    (def $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        let mut $f: $t = Default::default();
        $($crate::de_map_init!($($rest)*);)?
    };
    (opt_null $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        let mut $f: Option<Option<$t>> = None;
        $($crate::de_map_init!($($rest)*);)?
    };
    (raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        let mut $f: Option<$t> = None;
        $($crate::de_map_init!($($rest)*);)?
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! de_map_match {
    ($val:expr, $key:expr, allow,) => {
        let _ = ($key, $val);
    };
    ($val:expr, $key:expr, deny,) => {
        let _ = $val;
        if $key != "type" {
            return Err($crate::de::unknown_field($key, FIELDS));
        }
    };
    ($val:expr, $key:expr, $deny:tt, req $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = Some($crate::de::field::<$t>($val)?);
        } else {
            $crate::de_map_match!($val, $key, $deny, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt, req_alias $k:literal | $a:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k || $key == $a {
            $f = Some($crate::de::field::<$t>($val)?);
        } else {
            $crate::de_map_match!($val, $key, $deny, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt, opt $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = $crate::de::opt_field::<$t>($val)?;
        } else {
            $crate::de_map_match!($val, $key, $deny, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt, def $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = $crate::de::field::<$t>($val)?;
        } else {
            $crate::de_map_match!($val, $key, $deny, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt, opt_null $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = Some($crate::de::opt_field::<$t>($val)?);
        } else {
            $crate::de_map_match!($val, $key, $deny, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt, raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = Some(($parse)($val.get()).map_err($crate::de::custom_err)?);
        } else {
            $crate::de_map_match!($val, $key, $deny, $($($rest)*)?);
        }
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! de_map_aliases {
    ($obj:expr, ) => {};
    ($obj:expr, req_alias $k:literal | $a:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $obj.fields.iter().any(|(key, _)| key == $k) && $obj.fields.iter().any(|(key, _)| key == $a) {
            return Err($crate::de::duplicate_field($k));
        }
        $($crate::de_map_aliases!($obj, $($rest)*);)?
    };
    ($obj:expr, raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        $($crate::de_map_aliases!($obj, $($rest)*);)?
    };
    ($obj:expr, $kind:ident $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $($crate::de_map_aliases!($obj, $($rest)*);)?
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! de_map_keys {
    (@acc [$($acc:literal),*]) => { [$($acc),*] };
    (@acc [$($acc:literal),*] req $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] req_alias $k:literal | $a:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] opt $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] def $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] opt_null $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! de_map_finish {
    () => {};
    (req $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        let $f: $t = $f.ok_or_else(|| $crate::de::missing_field($k))?;
        $($crate::de_map_finish!($($rest)*);)?
    };
    (req_alias $k:literal | $a:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        let $f: $t = $f.ok_or_else(|| $crate::de::missing_field($k))?;
        $($crate::de_map_finish!($($rest)*);)?
    };
    (opt $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $($crate::de_map_finish!($($rest)*);)?
    };
    (def $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $($crate::de_map_finish!($($rest)*);)?
    };
    (opt_null $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $($crate::de_map_finish!($($rest)*);)?
    };
    (raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        let $f: $t = $f.ok_or_else(|| $crate::de::missing_field($k))?;
        $($crate::de_map_finish!($($rest)*);)?
    };
}

pub use crate::de_map;
