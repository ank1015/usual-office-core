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

impl<'de> RawObj<'de> {
    /// Returns the string `"type"` field, or `None` when absent or not a JSON string.
    pub fn kind(&self) -> Option<String> {
        self.tag("type")
    }

    /// Returns the string field named `key`, or `None` when absent or not a JSON string.
    pub fn tag(&self, key: &str) -> Option<String> {
        let mut out = None;
        for (k, v) in &self.fields {
            if k == key {
                out = serde_json::from_str::<String>(v.get()).ok();
            }
        }
        out
    }

    /// Returns the raw JSON value for `key` (last entry wins, matching `serde_json`).
    pub fn get(&self, key: &str) -> Option<&'de RawValue> {
        let mut out = None;
        for (k, v) in &self.fields {
            if k == key {
                out = Some(*v);
            }
        }
        out
    }

    /// Whether the object contains a field named `key`.
    pub fn has(&self, key: &str) -> bool {
        self.fields.iter().any(|(k, _)| k == key)
    }

    /// Re-encodes this scanned object's raw entries excluding `skip_key`, preserving all other
    /// fields (including duplicates and unknown fields) so an inner struct's `Deserialize` can
    /// validate them directly without `serde::__private::de::Content` buffering.
    ///
    /// # Errors
    /// Returns any JSON string escaping error (infallible in practice).
    pub fn without_key(&self, skip_key: &str) -> Result<String, serde_json::Error> {
        let mut out = String::with_capacity(self.raw.len());
        out.push('{');
        let mut first = true;
        for (k, v) in &self.fields {
            if k == skip_key {
                continue;
            }
            if !first {
                out.push(',');
            }
            first = false;
            if k.bytes().any(|b| b < 0x20 || b == b'"' || b == b'\\') {
                out.push_str(&serde_json::to_string(k.as_ref())?);
            } else {
                out.push('"');
                out.push_str(k.as_ref());
                out.push('"');
            }
            out.push(':');
            out.push_str(v.get());
        }
        out.push('}');
        Ok(out)
    }
}

/// Scans a JSON array once into borrowed `&RawValue` items.
///
/// # Errors
///
/// Returns any JSON syntax error or if the input is not a JSON array.
pub fn scan_array(raw: &str) -> Result<Vec<&RawValue>, serde_json::Error> {
    serde_json::from_str(raw)
}

/// Deserializes a JSON array by applying `parse_one` to each borrowed element slice.
///
/// # Errors
///
/// Returns any JSON syntax error or error from `parse_one`.
pub fn parse_array<T>(
    raw: &str,
    mut parse_one: impl FnMut(&str) -> Result<T, serde_json::Error>,
) -> Result<Vec<T>, serde_json::Error> {
    let items = scan_array(raw)?;
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        out.push(parse_one(item.get())?);
    }
    Ok(out)
}

/// Deserializes any value from `d` as raw JSON text via `Box<RawValue>`, avoiding both
/// `serde::__private::de::Content` buffering and `serde_json::Value` AST construction on
/// `from_str`/`from_slice`/`from_reader`, while remaining compatible with `serde_json::from_value`.
///
/// # Errors
///
/// Returns any error from the underlying deserializer.
#[inline]
pub fn raw_value<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Box<RawValue>, D::Error> {
    serde::Deserialize::deserialize(d)
}

/// Deserializes a type from any `serde::Deserializer` by grabbing its raw JSON slice and passing
/// it to `parse`. Eliminates `ContentDeserializer` and `Value` monomorphizations.
///
/// # Errors
///
/// Returns any error from `d` or `parse`.
#[inline]
pub fn from_raw<'de, D, T>(
    d: D,
    parse: fn(&str) -> Result<T, serde_json::Error>,
) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw = raw_value(d)?;
    parse(raw.get()).map_err(serde::de::Error::custom)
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
/// - `def_with "key" => ident: Type, default_expr` (`default_expr` when absent)
/// - `opt_null "key" => ident: Type` (`Option<Option<Type>>`: absent -> `None`, `null` -> `Some(None)`)
/// - `raw "key" => ident: Type, |s| expr` (parses field directly from raw JSON `&str`)
/// - `raw_val "key" => ident` (required borrowed `&RawValue` without parsing)
#[macro_export]
macro_rules! de_map {
    ($obj:expr, $ret:ty, deny($tag:literal), { $($spec:tt)* }, $build:expr) => {
        (|| -> ::std::result::Result<$ret, serde_json::Error> {
            #[allow(dead_code)]
            const FIELDS: &[&str] = &$crate::de_map_keys!(@acc [] $($spec)*);
            $crate::de_map_init!($($spec)*);
            $crate::de_map_aliases!($obj, $($spec)*);
            for (key, val) in $crate::de::sorted(&$obj) {
                $crate::de_map_match!(*val, key.as_ref(), deny($tag), $($spec)*);
            }
            $crate::de_map_finish!($($spec)*);
            Ok($build)
        })()
    };
    ($obj:expr, $ret:ty, deny, { $($spec:tt)* }, $build:expr) => {
        $crate::de_map!($obj, $ret, deny("type"), { $($spec)* }, $build)
    };
    ($obj:expr, $ret:ty, allow, { $($spec:tt)* }, $build:expr) => {
        (|| -> ::std::result::Result<$ret, serde_json::Error> {
            #[allow(dead_code)]
            const FIELDS: &[&str] = &$crate::de_map_keys!(@acc [] $($spec)*);
            $crate::de_map_init!($($spec)*);
            $crate::de_map_aliases!($obj, $($spec)*);
            for (key, val) in $crate::de::sorted(&$obj) {
                $crate::de_map_match!(*val, key.as_ref(), allow, $($spec)*);
            }
            $crate::de_map_finish!($($spec)*);
            Ok($build)
        })()
    };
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
    (def_with $k:literal => $f:ident : $t:ty, $d:expr $(, $($rest:tt)*)?) => {
        let mut $f: $t = $d;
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
    (raw_val $k:literal => $f:ident $(, $($rest:tt)*)?) => {
        let mut $f: Option<&serde_json::value::RawValue> = None;
        $($crate::de_map_init!($($rest)*);)?
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! de_map_match {
    ($val:expr, $key:expr, allow,) => {
        let _ = ($key, $val);
    };
    ($val:expr, $key:expr, deny($tag:literal),) => {
        let _ = $val;
        if $key != $tag {
            return Err($crate::de::unknown_field($key, FIELDS));
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, req $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = Some($crate::de::field::<$t>($val)?);
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, req_alias $k:literal | $a:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k || $key == $a {
            $f = Some($crate::de::field::<$t>($val)?);
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, opt $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = $crate::de::opt_field::<$t>($val)?;
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, def $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = $crate::de::field::<$t>($val)?;
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, def_with $k:literal => $f:ident : $t:ty, $d:expr $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = $crate::de::field::<$t>($val)?;
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, opt_null $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = Some($crate::de::opt_field::<$t>($val)?);
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = Some(($parse)($val.get()).map_err($crate::de::custom_err)?);
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
        }
    };
    ($val:expr, $key:expr, $deny:tt $(($tag:literal))?, raw_val $k:literal => $f:ident $(, $($rest:tt)*)?) => {
        if $key == $k {
            $f = Some($val);
        } else {
            $crate::de_map_match!($val, $key, $deny $(($tag))?, $($($rest)*)?);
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
    ($obj:expr, def_with $k:literal => $f:ident : $t:ty, $d:expr $(, $($rest:tt)*)?) => {
        $($crate::de_map_aliases!($obj, $($rest)*);)?
    };
    ($obj:expr, raw_val $k:literal => $f:ident $(, $($rest:tt)*)?) => {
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
    (@acc [$($acc:literal),*] def_with $k:literal => $f:ident : $t:ty, $d:expr $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] opt_null $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        $crate::de_map_keys!(@acc [$($acc,)* $k] $($($rest)*)?)
    };
    (@acc [$($acc:literal),*] raw_val $k:literal => $f:ident $(, $($rest:tt)*)?) => {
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
    (def_with $k:literal => $f:ident : $t:ty, $d:expr $(, $($rest:tt)*)?) => {
        $($crate::de_map_finish!($($rest)*);)?
    };
    (opt_null $k:literal => $f:ident : $t:ty $(, $($rest:tt)*)?) => {
        $($crate::de_map_finish!($($rest)*);)?
    };
    (raw $k:literal => $f:ident : $t:ty, $parse:expr $(, $($rest:tt)*)?) => {
        let $f: $t = $f.ok_or_else(|| $crate::de::missing_field($k))?;
        $($crate::de_map_finish!($($rest)*);)?
    };
    (raw_val $k:literal => $f:ident $(, $($rest:tt)*)?) => {
        let $f: &serde_json::value::RawValue = $f.ok_or_else(|| $crate::de::missing_field($k))?;
        $($crate::de_map_finish!($($rest)*);)?
    };
}

pub use crate::de_map;
