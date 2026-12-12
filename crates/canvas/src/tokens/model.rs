//! Tokens, themes and the rules their fields keep (CANVAS-TOKEN-001 to -004).

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};

use super::error::{Error, code};

/// The most tokens a canvas tab holds.
pub const MAX_TOKENS: usize = 500;
/// The most themes a tab holds besides the default theme.
pub const MAX_THEMES: usize = 8;
/// The longest token name, `--` included.
pub const MAX_NAME: usize = 128;
/// The longest token value.
pub const MAX_VALUE: usize = 512;
/// The longest token description.
pub const MAX_DESCRIPTION: usize = 1024;
/// The name of the theme every token's `value` belongs to. It has no entry in the theme list.
pub const DEFAULT_THEME: &str = "default";

/// The eleven token types, in the order tokens are listed (CANVAS-TOKEN-002).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum TokenKind {
    Color,
    Opacity,
    Radius,
    Spacing,
    Container,
    Breakpoint,
    FontFamily,
    FontWeight,
    FontSize,
    LineHeight,
    LetterSpacing,
}

impl TokenKind {
    /// Every kind, in listing order: surface, layout, type.
    pub const ALL: [TokenKind; 11] = [
        TokenKind::Color,
        TokenKind::Opacity,
        TokenKind::Radius,
        TokenKind::Spacing,
        TokenKind::Container,
        TokenKind::Breakpoint,
        TokenKind::FontFamily,
        TokenKind::FontWeight,
        TokenKind::FontSize,
        TokenKind::LineHeight,
        TokenKind::LetterSpacing,
    ];

    /// Its place in listing order.
    pub fn rank(self) -> usize {
        self as usize
    }

    /// The Tailwind v4 namespace it exports under.
    pub fn namespace(self) -> &'static str {
        match self {
            TokenKind::Color => "--color-",
            TokenKind::Opacity => "--opacity-",
            TokenKind::Radius => "--radius-",
            TokenKind::Spacing => "--spacing-",
            TokenKind::Container => "--container-",
            TokenKind::Breakpoint => "--breakpoint-",
            TokenKind::FontFamily => "--font-",
            TokenKind::FontWeight => "--font-weight-",
            TokenKind::FontSize => "--text-",
            TokenKind::LineHeight => "--leading-",
            TokenKind::LetterSpacing => "--tracking-",
        }
    }

    /// The stem new tokens of this kind are named from.
    pub fn stem(self) -> &'static str {
        match self {
            TokenKind::Color => "color",
            TokenKind::Opacity => "opacity",
            TokenKind::Radius => "radius",
            TokenKind::Spacing => "spacing",
            TokenKind::Container => "container",
            TokenKind::Breakpoint => "breakpoint",
            TokenKind::FontFamily => "font",
            TokenKind::FontWeight => "weight",
            TokenKind::FontSize => "size",
            TokenKind::LineHeight => "line-height",
            TokenKind::LetterSpacing => "letter-spacing",
        }
    }

    /// The value a new token of this kind starts with in the editor.
    pub fn new_value(self) -> &'static str {
        match self {
            TokenKind::Color => "#111111",
            TokenKind::Opacity => "1",
            TokenKind::Radius | TokenKind::Spacing => "8px",
            TokenKind::Container => "1200px",
            TokenKind::Breakpoint => "768px",
            TokenKind::FontFamily => "Inter, sans-serif",
            TokenKind::FontWeight => "400",
            TokenKind::FontSize => "16px",
            TokenKind::LineHeight => "1.5",
            TokenKind::LetterSpacing => "0em",
        }
    }

    /// The kind's label in the Markdown export.
    pub fn label(self) -> &'static str {
        match self {
            TokenKind::Color => "Colour",
            TokenKind::Opacity => "Opacity",
            TokenKind::Radius => "Radius",
            TokenKind::Spacing => "Spacing",
            TokenKind::Container => "Container",
            TokenKind::Breakpoint => "Breakpoint",
            TokenKind::FontFamily => "Font family",
            TokenKind::FontWeight => "Font weight",
            TokenKind::FontSize => "Font size",
            TokenKind::LineHeight => "Line height",
            TokenKind::LetterSpacing => "Letter spacing",
        }
    }

    /// Its name in JSON: `color`, `fontFamily`, ….
    pub fn as_str(self) -> &'static str {
        match self {
            TokenKind::Color => "color",
            TokenKind::Opacity => "opacity",
            TokenKind::Radius => "radius",
            TokenKind::Spacing => "spacing",
            TokenKind::Container => "container",
            TokenKind::Breakpoint => "breakpoint",
            TokenKind::FontFamily => "fontFamily",
            TokenKind::FontWeight => "fontWeight",
            TokenKind::FontSize => "fontSize",
            TokenKind::LineHeight => "lineHeight",
            TokenKind::LetterSpacing => "letterSpacing",
        }
    }
}

/// Who changed something last, and when: the author's name and the time in ms since the epoch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Stamp {
    pub by: String,
    pub at: f64,
}

/// A design token, as `canvas.tokens()` lists it and the file keeps it (CANVAS-TOKEN-001).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Token {
    pub id: String,
    pub name: String,
    pub kind: TokenKind,
    pub value: String,
    /// The value under each theme (by theme id) where it differs from `value`.
    #[serde(default)]
    pub themes: BTreeMap<String, String>,
    #[serde(default)]
    pub description: String,
    pub order: u32,
    pub updated: Stamp,
}

/// A theme: its id and its name, `^[a-z0-9][a-z0-9-]{0,31}$`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(deny_unknown_fields)]
pub struct Theme {
    pub id: String,
    pub name: String,
}

/// A token value as an operation gives it: a string, or a number taken as its text.
/// Fields of this type are `string | number` in TypeScript.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct TokenValue(pub String);

#[cfg(feature = "schema")]
impl schemars::JsonSchema for TokenValue {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "TokenValue".into()
    }

    fn json_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
        schemars::json_schema!({
            "description": "A token value: a string, or a number taken as its text.",
            "type": ["string", "number"],
        })
    }
}

impl<'de> Deserialize<'de> for TokenValue {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V;
        impl serde::de::Visitor<'_> for V {
            type Value = TokenValue;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a string or number")
            }
            fn visit_str<E>(self, v: &str) -> Result<TokenValue, E> {
                Ok(TokenValue(v.to_owned()))
            }
            fn visit_string<E>(self, v: String) -> Result<TokenValue, E> {
                Ok(TokenValue(v))
            }
            fn visit_i64<E>(self, v: i64) -> Result<TokenValue, E> {
                Ok(TokenValue(v.to_string()))
            }
            fn visit_u64<E>(self, v: u64) -> Result<TokenValue, E> {
                Ok(TokenValue(v.to_string()))
            }
            fn visit_f64<E>(self, value: f64) -> Result<TokenValue, E> {
                if value.fract() == 0.0 && value.abs() < 1e15 {
                    #[allow(clippy::cast_possible_truncation)]
                    return Ok(TokenValue(format!("{}", value as i64)));
                }
                Ok(TokenValue(value.to_string()))
            }
        }
        deserializer.deserialize_any(V)
    }
}

impl From<&str> for TokenValue {
    fn from(value: &str) -> Self {
        TokenValue(value.to_owned())
    }
}

/// Is this a caller id: 1–64 characters of `A–Z a–z 0–9 _ -` (README)?
pub fn is_id(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The stored name for what someone typed: trimmed, runs of spaces made `-`, `--` added.
/// `color primary` and `--color-primary` are the same name. The result still has to pass
/// [`is_token_name`].
pub fn normalize_name(value: &str) -> String {
    let mut text = String::new();
    let mut space = false;
    for ch in value.trim().chars() {
        if ch.is_whitespace() {
            space = true;
            continue;
        }
        if space {
            text.push('-');
            space = false;
        }
        text.push(ch);
    }
    if text.is_empty() || text.starts_with("--") {
        text
    } else {
        format!("--{}", text.trim_start_matches('-'))
    }
}

/// Is this a token name: `^--[a-zA-Z0-9_-]+$`, at most 128 characters?
pub fn is_token_name(value: &str) -> bool {
    value.len() <= MAX_NAME
        && value.len() > 2
        && value.starts_with("--")
        && value[2..]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Is this a theme name: `^[a-z0-9][a-z0-9-]{0,31}$`, and not `default`?
pub fn is_theme_name(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 32
        && value != DEFAULT_THEME
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// A value fit to sit inside a style block: trimmed, 1–512 characters, with no `;`, `{`, `}`,
/// `<`, `>`, `\` or line break, and closed: its quotes and brackets balanced, no comment.
/// `None` when it is not one.
///
/// spec: the spec lists only the characters; a value with an unclosed `"` or `'`, an unbalanced
/// `(` / `)` or `[` / `]`, or a `/*` is refused too, since written into the token block it
/// would swallow the declarations after it.
pub fn normalize_value(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_VALUE {
        return None;
    }
    if trimmed
        .chars()
        .any(|c| matches!(c, ';' | '{' | '}' | '<' | '>' | '\\' | '\n' | '\r'))
    {
        return None;
    }
    let mut quote: Option<char> = None;
    let mut open: Vec<char> = Vec::new();
    let mut last = '\0';
    for c in trimmed.chars() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None => match c {
                '"' | '\'' => quote = Some(c),
                '(' => open.push(')'),
                '[' => open.push(']'),
                ')' | ']' => {
                    if open.pop() != Some(c) {
                        return None;
                    }
                }
                '*' if last == '/' => return None,
                _ => {}
            },
        }
        last = c;
    }
    (quote.is_none() && open.is_empty()).then(|| trimmed.to_owned())
}

/// The token a value aliases when the whole value is `var(--other)`, else `None`.
pub fn alias_of(value: &str) -> Option<&str> {
    let inner = value.trim().strip_prefix("var(")?.strip_suffix(')')?.trim();
    is_token_name(inner).then_some(inner)
}

/// Every custom property a value reads through `var()`, anywhere in it, in order.
pub fn referenced_names(value: &str) -> Vec<&str> {
    let mut names = Vec::new();
    for (start, _) in var_calls(value) {
        let name = name_at(value, start);
        if name.len() > 2 {
            names.push(name);
        }
    }
    names
}

/// The byte offsets just after each `var(` (ASCII case-insensitive) and the whitespace after it.
pub(crate) fn var_calls(text: &str) -> Vec<(usize, usize)> {
    let bytes = text.as_bytes();
    let mut calls = Vec::new();
    let mut from = 3;
    while from < bytes.len() {
        let Some(pos) = bytes[from..].iter().position(|&b| b == b'(') else {
            break;
        };
        let lparen = from + pos;
        let at = lparen - 3;
        if bytes[at..lparen].eq_ignore_ascii_case(b"var")
            && (at == 0 || !is_ident_byte(bytes[at - 1]))
        {
            let open = lparen + 1;
            let mut start = open;
            while start < bytes.len() && bytes[start].is_ascii_whitespace() {
                start += 1;
            }
            calls.push((start, open));
            from = open + 3;
        } else {
            from = lparen + 1;
        }
    }
    calls
}

/// The custom property name at `start` (`--` and name characters), or an empty string.
pub(crate) fn name_at(text: &str, start: usize) -> &str {
    let bytes = text.as_bytes();
    if !text[start..].starts_with("--") {
        return "";
    }
    let mut end = start + 2;
    while end < bytes.len()
        && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'_' || bytes[end] == b'-')
    {
        end += 1;
    }
    &text[start..end]
}

/// Is the name at `start..end` followed by spaces and then `,` or `)`?
pub(crate) fn ends_reference(text: &str, end: usize) -> bool {
    text[end..]
        .trim_start_matches(|c: char| c.is_ascii_whitespace())
        .starts_with([',', ')'])
}

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// The tokens and themes of one canvas tab.
///
/// Tokens are kept in listing order (kind, then `order`, then name), and within each kind
/// their `order`s are `0..n`. Themes are kept in display order.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Tokens {
    pub tokens: Vec<Token>,
    pub themes: Vec<Theme>,
}

impl Tokens {
    /// Tokens and themes read from a file, checked against every rule here. The message of a
    /// refusal names the first problem found.
    pub fn from_parts(tokens: Vec<Token>, themes: Vec<Theme>) -> Result<Self, Error> {
        let state = Tokens { tokens, themes };
        state.check()?;
        let mut state = state;
        state.sort();
        Ok(state)
    }

    fn check(&self) -> Result<(), Error> {
        if self.themes.len() > MAX_THEMES {
            return Err(Error::new(code::TOO_LARGE, "more than 8 themes"));
        }
        if self.tokens.len() > MAX_TOKENS {
            return Err(Error::new(code::TOO_LARGE, "more than 500 tokens"));
        }
        let mut ids: Vec<&str> = Vec::new();
        for theme in &self.themes {
            if !is_id(&theme.id) {
                return Err(Error::invalid(format!(
                    "theme id {:?} is not an id",
                    theme.id
                )));
            }
            if !is_theme_name(&theme.name) {
                return Err(Error::invalid(format!(
                    "theme name {:?} is not a theme name",
                    theme.name
                )));
            }
            if self.themes.iter().filter(|t| t.name == theme.name).count() > 1 {
                return Err(Error::invalid(format!(
                    "two themes are named {}",
                    theme.name
                )));
            }
            ids.push(&theme.id);
        }
        for token in &self.tokens {
            if !is_id(&token.id) {
                return Err(Error::invalid(format!(
                    "token id {:?} is not an id",
                    token.id
                )));
            }
            ids.push(&token.id);
            if !is_token_name(&token.name) {
                return Err(Error::invalid(format!(
                    "token {}: {:?} is not a token name",
                    token.id, token.name
                )));
            }
            if self.tokens.iter().filter(|t| t.name == token.name).count() > 1 {
                return Err(Error::invalid(format!(
                    "two tokens are named {}",
                    token.name
                )));
            }
            if normalize_value(&token.value).as_deref() != Some(token.value.as_str()) {
                return Err(Error::invalid(format!(
                    "token {}: {:?} is not a token value",
                    token.name, token.value
                )));
            }
            for (theme, value) in &token.themes {
                if self.theme(theme).is_none() {
                    return Err(Error::not_found_msg(format!(
                        "token {}: no theme {theme}",
                        token.name
                    )));
                }
                if normalize_value(value).as_deref() != Some(value.as_str()) {
                    return Err(Error::invalid(format!(
                        "token {}: {value:?} is not a token value",
                        token.name
                    )));
                }
            }
            if token.description.chars().count() > MAX_DESCRIPTION {
                return Err(Error::invalid(format!(
                    "token {}: the description is longer than 1024 characters",
                    token.name
                )));
            }
        }
        for kind in TokenKind::ALL {
            let mut orders: Vec<u32> = self
                .tokens
                .iter()
                .filter(|t| t.kind == kind)
                .map(|t| t.order)
                .collect();
            crate::de::sort(&mut orders);
            if orders.iter().enumerate().any(|(i, &o)| o as usize != i) {
                return Err(Error::invalid(format!(
                    "the orders of the {} tokens are not 0 to {}",
                    kind.as_str(),
                    orders.len().saturating_sub(1)
                )));
            }
        }
        let mut sorted = ids.clone();
        crate::de::sort(&mut sorted);
        if let Some([id, ..]) = sorted.windows(2).find(|pair| pair[0] == pair[1]) {
            return Err(Error::new(
                code::DUPLICATE_ID,
                format!("the id {id} is used twice"),
            ));
        }
        Ok(())
    }

    /// Puts the tokens in listing order.
    pub(crate) fn sort(&mut self) {
        crate::de::sort_by(&mut self.tokens, |a, b| {
            a.kind
                .rank()
                .cmp(&b.kind.rank())
                .then(a.order.cmp(&b.order))
                .then_with(|| a.name.cmp(&b.name))
        });
    }

    /// A token by id.
    pub fn token(&self, id: &str) -> Option<&Token> {
        self.tokens.iter().find(|t| t.id == id)
    }

    /// A token by name (`--x`).
    pub fn named(&self, name: &str) -> Option<&Token> {
        self.tokens.iter().find(|t| t.name == name)
    }

    /// A theme by id.
    pub fn theme(&self, id: &str) -> Option<&Theme> {
        self.themes.iter().find(|t| t.id == id)
    }

    /// A theme by name.
    pub fn theme_named(&self, name: &str) -> Option<&Theme> {
        self.themes.iter().find(|t| t.name == name)
    }

    /// A theme by id, else by name.
    pub fn theme_by_id_or_name(&self, key: &str) -> Option<&Theme> {
        self.theme(key).or_else(|| self.theme_named(key))
    }

    /// A token's value under a theme (by id): its `themes` entry, else its default.
    pub fn effective_value<'a>(token: &'a Token, theme: Option<&str>) -> &'a str {
        theme
            .and_then(|theme| token.themes.get(theme))
            .map_or(token.value.as_str(), String::as_str)
    }

    /// `canvas.resolveToken(name, theme?)`: the value a token comes to under a theme (an id or a
    /// name), its aliases followed, or `None` for a missing token, a loop, or an unknown theme.
    pub fn resolve(&self, name: &str, theme: Option<&str>) -> Option<String> {
        let theme = match theme {
            None | Some(DEFAULT_THEME) => None,
            Some(key) => Some(self.theme_by_id_or_name(key)?.id.as_str()),
        };
        let mut seen: Vec<&str> = Vec::new();
        let mut current = normalize_name(name);
        loop {
            if seen.contains(&current.as_str()) {
                return None;
            }
            let token = self.named(&current)?;
            seen.push(&token.name);
            let value = Self::effective_value(token, theme);
            match alias_of(value) {
                Some(next) => current = next.to_owned(),
                None => return Some(value.to_owned()),
            }
        }
    }

    /// `canvas.nextTokenName(kind)`: `--<stem>-N` with the smallest N from 1 no token has.
    pub fn next_token_name(&self, kind: TokenKind) -> String {
        // At most 500 tokens, so one of the first 501 names is free.
        (1..=MAX_TOKENS + 1)
            .map(|n| format!("--{}-{n}", kind.stem()))
            .find(|name| self.named(name).is_none())
            .unwrap_or_default()
    }

    /// `canvas.tokens({ kinds?, namePattern? })`, in listing order.
    pub fn list(&self, kinds: Option<&[TokenKind]>, name_pattern: Option<&str>) -> Vec<&Token> {
        self.tokens
            .iter()
            .filter(|t| kinds.is_none_or(|kinds| kinds.contains(&t.kind)))
            .filter(|t| name_pattern.is_none_or(|pattern| glob_matches(pattern, &t.name)))
            .collect()
    }

    /// The theme id a frame's root names with `data-uo-theme`, or `None` for an unknown name.
    pub fn theme_for_attribute(&self, value: &str) -> Option<&str> {
        self.theme_named(value).map(|t| t.id.as_str())
    }

    /// The value of `data-uo-theme` that `setTheme` writes for a theme id, or `None` (remove the
    /// attribute) for `null` (CANVAS-TOKEN-005).
    pub fn theme_attribute(&self, theme: Option<&str>) -> Result<Option<String>, Error> {
        match theme {
            None => Ok(None),
            Some(id) => self
                .theme(id)
                .map(|t| Some(t.name.clone()))
                .ok_or_else(|| Error::not_found_msg(format!("no theme {id}"))),
        }
    }

    /// The tokens whose value, default or themed, names `name` through `var()`, other than the
    /// token itself.
    pub fn naming(&self, name: &str) -> Vec<&Token> {
        self.tokens
            .iter()
            .filter(|t| t.name != name)
            .filter(|t| {
                std::iter::once(&t.value)
                    .chain(t.themes.values())
                    .any(|v| referenced_names(v).contains(&name))
            })
            .collect()
    }
}

/// A case-insensitive glob where `*` is any run of characters (`--color-*`, `*brand*`).
pub fn glob_matches(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.to_lowercase().chars().collect();
    let text: Vec<char> = text.to_lowercase().chars().collect();
    // The classic two-pointer match with one backtrack point for the last `*`.
    let (mut p, mut t) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        if p < pattern.len() && pattern[p] == '*' {
            star = Some((p, t));
            p += 1;
        } else if p < pattern.len() && pattern[p] == text[t] {
            p += 1;
            t += 1;
        } else if let Some((sp, st)) = star {
            p = sp + 1;
            t = st + 1;
            star = Some((sp, st + 1));
        } else {
            return false;
        }
    }
    pattern[p..].iter().all(|&c| c == '*')
}
