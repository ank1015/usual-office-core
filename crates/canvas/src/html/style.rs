//! Inline style editing as a declaration list (CANVAS-EL-013, -016).

use super::error::{HtmlError, limits};

/// One declaration of a `style` value.
#[derive(Debug, Clone)]
pub(crate) struct Decl {
    /// Where it starts (its property's first byte).
    pub start: usize,
    /// Past its `;` and the whitespace after it (or the end of the text).
    pub end: usize,
    /// The property as written, ASCII-lowercased unless custom.
    pub name: String,
    pub name_end: usize,
    /// The end of its value and priority, trailing whitespace left out.
    pub content_end: usize,
    pub value: String,
    pub important: bool,
}

/// The declarations of a `style` value, skipping comments and anything that is not one.
pub(crate) fn parse_decls(s: &str) -> Vec<Decl> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        // Skip whitespace, `;` and comments between declarations.
        if b[i].is_ascii_whitespace() || b[i] == b';' {
            i += 1;
            continue;
        }
        if b[i..].starts_with(b"/*") {
            i = s[i + 2..].find("*/").map_or(b.len(), |e| i + 2 + e + 2);
            continue;
        }
        let start = i;
        let mut colon = None;
        let mut depth: Vec<u8> = Vec::new();
        let mut quote = 0u8;
        while i < b.len() {
            let c = b[i];
            if quote != 0 {
                if c == b'\\' {
                    i += 1;
                } else if c == quote {
                    quote = 0;
                }
            } else if b[i..].starts_with(b"/*") {
                i = s[i + 2..].find("*/").map_or(b.len(), |e| i + 2 + e + 2);
                continue;
            } else {
                match c {
                    b'"' | b'\'' => quote = c,
                    b'(' => depth.push(b')'),
                    b'[' => depth.push(b']'),
                    b'{' => depth.push(b'}'),
                    b')' | b']' | b'}' => {
                        if depth.last() == Some(&c) {
                            depth.pop();
                        }
                    }
                    b':' if depth.is_empty() && colon.is_none() => colon = Some(i),
                    b';' if depth.is_empty() => break,
                    b'\\' => i += 1,
                    _ => {}
                }
            }
            i += 1;
        }
        let semi = i.min(b.len());
        let mut end = if semi < b.len() { semi + 1 } else { semi };
        while end < b.len() && b[end].is_ascii_whitespace() {
            end += 1;
        }
        i = end;
        let Some(colon) = colon else { continue };
        let raw_name = s[start..colon].trim_end();
        if raw_name.is_empty() || raw_name.contains(|c: char| c.is_ascii_whitespace()) {
            continue;
        }
        let name_end = start + raw_name.len();
        let mut content_end = semi;
        while content_end > colon + 1 && b[content_end - 1].is_ascii_whitespace() {
            content_end -= 1;
        }
        let mut value = s[colon + 1..content_end].trim().to_string();
        let mut important = false;
        if let Some(bang) = value.rfind('!')
            && value[bang + 1..].trim().eq_ignore_ascii_case("important")
        {
            important = true;
            value = value[..bang].trim_end().to_string();
        }
        out.push(Decl {
            start,
            end,
            name: normalize_name(raw_name),
            name_end,
            content_end,
            value,
            important,
        });
    }
    out
}

fn normalize_name(name: &str) -> String {
    if name.starts_with("--") {
        name.to_string()
    } else {
        name.to_ascii_lowercase()
    }
}

/// A property name for `setStyle`: lowercased unless custom.
pub(crate) fn property_name(name: &str) -> Result<String, HtmlError> {
    let n = normalize_name(name);
    let ok = if let Some(rest) = n.strip_prefix("--") {
        !rest.is_empty()
            && !rest
                .chars()
                .any(|c| c.is_whitespace() || c == ':' || c == ';')
    } else {
        let body = n.strip_prefix('-').unwrap_or(&n);
        let mut chars = body.chars();
        chars.next().is_some_and(|c| c.is_ascii_lowercase())
            && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    if ok {
        Ok(n)
    } else {
        Err(HtmlError::invalid_value(format!(
            "{name:?} is not a CSS property name"
        )))
    }
}

/// A style value for `setStyle` (CANVAS-EL-016).
pub(crate) fn check_value(property: &str, value: &str) -> Result<(), HtmlError> {
    let bad = |why: &str| {
        Err(HtmlError::invalid_value(format!(
            "the value of {property} {why}"
        )))
    };
    let chars = value.chars().count();
    if chars == 0 || chars > limits::STYLE_VALUE_CHARS {
        return bad("must be 1–10,000 characters");
    }
    if value.contains("/*") {
        return bad("may not contain a comment");
    }
    if value.contains(['\n', '\r', '\u{c}']) {
        return bad("may not contain a line break");
    }
    let mut depth: Vec<char> = Vec::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for c in value.chars() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' {
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            continue;
        }
        // spec: `;`, `{` and `}` are refused outside strings and parentheses, brackets or not:
        // a browser's declaration parser may read them as the declaration's or the block's end.
        let in_parens = depth.contains(&')');
        match c {
            '"' | '\'' => quote = Some(c),
            ';' | '{' | '}' if !in_parens => {
                return bad("may not contain ;, { or } outside strings and parentheses");
            }
            '(' => depth.push(')'),
            '[' => depth.push(']'),
            '{' => depth.push('}'),
            ')' | ']' | '}' => {
                if depth.pop() != Some(c) {
                    return bad("has unbalanced brackets");
                }
            }
            '!' if depth.is_empty() => {
                return bad("may not contain ; or ! outside strings and brackets");
            }
            _ => {}
        }
    }
    if escaped {
        return bad("may not end in a backslash");
    }
    if quote.is_some() {
        return bad("has an unbalanced quote");
    }
    if !depth.is_empty() {
        return bad("has unbalanced brackets");
    }
    Ok(())
}

/// The property's value and priority (its last declaration).
pub(crate) fn get_property(style: &str, property: &str) -> Option<(String, bool)> {
    parse_decls(style)
        .into_iter()
        .rev()
        .find(|d| d.name == property)
        .map(|d| (d.value, d.important))
}

fn cut(s: &str, ranges: &mut [(usize, usize)]) -> String {
    ranges.sort_unstable();
    let mut out = String::with_capacity(s.len());
    let mut from = 0;
    for &(a, b) in ranges.iter() {
        if a < from {
            continue;
        }
        out.push_str(&s[from..a]);
        from = b;
    }
    out.push_str(&s[from..]);
    out
}

/// Sets (`Some((value, important))`) or removes (`None`) a property (CANVAS-EL-013). The
/// result may be blank, which removes the attribute.
pub(crate) fn set_property(style: &str, property: &str, value: Option<(&str, bool)>) -> String {
    let decls: Vec<Decl> = parse_decls(style)
        .into_iter()
        .filter(|d| d.name == property)
        .collect();
    match value {
        None => {
            let mut ranges: Vec<(usize, usize)> = decls.iter().map(|d| (d.start, d.end)).collect();
            cut(style, &mut ranges)
        }
        Some((v, important)) => {
            let written = if important {
                format!("{v} !important")
            } else {
                v.to_string()
            };
            if let Some(last) = decls.last() {
                if decls.len() == 1 && last.value == v && last.important == important {
                    return style.to_string();
                }
                let mut s = String::with_capacity(style.len() + written.len());
                s.push_str(&style[..last.name_end]);
                s.push_str(": ");
                s.push_str(&written);
                s.push_str(&style[last.content_end..]);
                let mut ranges: Vec<(usize, usize)> = decls[..decls.len() - 1]
                    .iter()
                    .map(|d| (d.start, d.end))
                    .collect();
                cut(&s, &mut ranges)
            } else {
                let base = style.trim_end();
                let mut s = base.to_string();
                if !base.is_empty() {
                    if !base.ends_with(';') {
                        s.push(';');
                    }
                    s.push(' ');
                }
                s.push_str(property);
                s.push_str(": ");
                s.push_str(&written);
                s.push(';');
                s
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_el_013_style_rules() {
        assert_eq!(
            set_property("margin:0", "color", Some(("red", false))),
            "margin:0; color: red;"
        );
        assert_eq!(
            set_property("margin:0; color: red;", "margin", None),
            "color: red;"
        );
        assert_eq!(set_property("color: red;", "color", None), "");
        assert_eq!(
            set_property("display:flex", "display", Some(("none", true))),
            "display: none !important"
        );
        assert_eq!(
            set_property("a:1;b:2;a:3", "a", Some(("4", false))),
            "b:2;a: 4"
        );
        assert_eq!(
            set_property("", "translate", Some(("12px 4px", true))),
            "translate: 12px 4px !important;"
        );
        assert_eq!(
            set_property("background: url(a;b.png); x: 1", "x", None),
            "background: url(a;b.png); "
        );
        assert_eq!(
            get_property("display: flex !IMPORTANT", "display"),
            Some(("flex".into(), true))
        );
    }

    #[test]
    fn canvas_el_016_names_and_values() {
        assert_eq!(property_name("Color").unwrap(), "color");
        assert_eq!(property_name("--Accent").unwrap(), "--Accent");
        assert_eq!(property_name("-webkit-box").unwrap(), "-webkit-box");
        assert!(property_name("1a").is_err());
        assert!(property_name("a b").is_err());
        assert!(check_value("color", "red; display:none").is_err());
        assert!(check_value("color", "var(--brand)").is_ok());
        assert!(check_value("content", "\"a;b!\"").is_ok());
        assert!(check_value("x", "a /* b */").is_err());
        assert!(check_value("x", "(a").is_err());
        assert!(check_value("x", "'a").is_err());
        assert!(check_value("x", "").is_err());
        assert!(check_value("x", &"a".repeat(10_001)).is_err());
    }
}
