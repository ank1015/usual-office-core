//! Token and theme renames as text rewrites (CANVAS-TOKEN-007, -009).
//!
//! A rename reaches every frame's source and every own active component's template and CSS in
//! the same batch. The tokens module renames inside token values itself; for the rest it returns
//! a [`Rewrite`], which the canvas runs over each text and which says what each becomes.

use serde::{Deserialize, Serialize};

use super::model::{ends_reference, name_at, var_calls};

/// One rename to carry through CSS and HTML text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Rewrite {
    /// `var(--from` followed by spaces, `,` or `)` becomes `var(--to` (CANVAS-TOKEN-009).
    Token { from: String, to: String },
    /// `data-uo-theme="from"` (quoted either way) and `[data-uo-theme=from]` become `to`
    /// (CANVAS-TOKEN-007). `from` and `to` are theme names.
    Theme { from: String, to: String },
}

impl<'de> Deserialize<'de> for Rewrite {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Rewrite;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a rename rewrite")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Rewrite, A::Error> {
                let mut kind: Option<String> = None;
                let mut from: Option<String> = None;
                let mut to: Option<String> = None;
                while let Some(k) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                    match k.as_ref() {
                        "kind" => kind = Some(map.next_value()?),
                        "from" => from = Some(map.next_value()?),
                        "to" => to = Some(map.next_value()?),
                        _ => {
                            map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                let from = from.ok_or_else(|| serde::de::Error::missing_field("from"))?;
                let to = to.ok_or_else(|| serde::de::Error::missing_field("to"))?;
                match kind
                    .as_deref()
                    .ok_or_else(|| serde::de::Error::missing_field("kind"))?
                {
                    "token" => Ok(Rewrite::Token { from, to }),
                    "theme" => Ok(Rewrite::Theme { from, to }),
                    other => Err(serde::de::Error::unknown_variant(
                        other,
                        &["token", "theme"],
                    )),
                }
            }
        }
        d.deserialize_map(V)
    }
}

impl Rewrite {
    /// The text with the rename made, or `None` when it names nothing the rename reaches.
    pub fn apply(&self, text: &str) -> Option<String> {
        match self {
            Rewrite::Token { from, to } => rename_token_refs(text, from, to),
            Rewrite::Theme { from, to } => rename_theme_attrs(text, from, to),
        }
    }
}

/// Every `var(--from` that names the token, `var(` in any case and the spaces after it kept,
/// with `--to` in place of `--from`. `None` when there is none.
pub fn rename_token_refs(text: &str, from: &str, to: &str) -> Option<String> {
    let mut out = String::new();
    let mut copied = 0;
    for (start, _) in var_calls(text) {
        let name = name_at(text, start);
        if name == from && ends_reference(text, start + name.len()) {
            out.push_str(&text[copied..start]);
            out.push_str(to);
            copied = start + name.len();
        }
    }
    if copied == 0 {
        return None;
    }
    out.push_str(&text[copied..]);
    Some(out)
}

const THEME_ATTR: &[u8] = b"data-uo-theme";

/// Every `data-uo-theme` attribute or attribute selector whose value is `from`, with `to` in its
/// place: quoted values keep their quotes; an unquoted one (`[data-uo-theme=dark]`) is written
/// quoted. `None` when there is none.
pub fn rename_theme_attrs(text: &str, from: &str, to: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = String::new();
    let mut copied = 0;
    let mut at = 0;
    while at + THEME_ATTR.len() <= bytes.len() {
        if !bytes[at..at + THEME_ATTR.len()].eq_ignore_ascii_case(THEME_ATTR)
            || (at > 0 && is_name_byte(bytes[at - 1]))
        {
            at += 1;
            continue;
        }
        let mut i = at + THEME_ATTR.len();
        if i < bytes.len() && is_name_byte(bytes[i]) {
            at = i;
            continue;
        }
        i = skip_space(bytes, i);
        if i >= bytes.len() || bytes[i] != b'=' {
            at = i.max(at + 1);
            continue;
        }
        i = skip_space(bytes, i + 1);
        if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
            let quote = bytes[i];
            let start = i + 1;
            let Some(len) = bytes[start..].iter().position(|&b| b == quote) else {
                break;
            };
            if &text[start..start + len] == from {
                out.push_str(&text[copied..start]);
                out.push_str(to);
                copied = start + len;
            }
            at = start + len + 1;
        } else {
            let start = i;
            let mut end = start;
            while end < bytes.len()
                && !bytes[end].is_ascii_whitespace()
                && !matches!(
                    bytes[end],
                    b'/' | b'>' | b']' | b'"' | b'\'' | b'=' | b'<' | b'`'
                )
            {
                end += 1;
            }
            let follows = end == bytes.len()
                || bytes[end].is_ascii_whitespace()
                || matches!(bytes[end], b'/' | b'>' | b']');
            if &text[start..end] == from && follows && end < bytes.len() {
                out.push_str(&text[copied..start]);
                out.push('"');
                out.push_str(to);
                out.push('"');
                copied = end;
            }
            at = end.max(start + 1);
        }
    }
    if copied == 0 {
        return None;
    }
    out.push_str(&text[copied..]);
    Some(out)
}

fn skip_space(bytes: &[u8], mut at: usize) -> usize {
    while at < bytes.len() && bytes[at].is_ascii_whitespace() {
        at += 1;
    }
    at
}

fn is_name_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'-' || b == b'_'
}
