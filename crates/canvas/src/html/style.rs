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
    crate::de::sort(ranges);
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

const WIDE: [&str; 5] = ["inherit", "initial", "unset", "revert", "revert-layer"];
const LINE_STYLES: [&str; 10] = [
    "none", "hidden", "dotted", "dashed", "solid", "double", "groove", "ridge", "inset", "outset",
];

/// A shorthand's own longhands, in the order its values give them.
fn longhands(shorthand: &str) -> Option<&'static [&'static str]> {
    Some(match shorthand {
        "margin" => &["margin-top", "margin-right", "margin-bottom", "margin-left"],
        "padding" => &[
            "padding-top",
            "padding-right",
            "padding-bottom",
            "padding-left",
        ],
        "inset" => &["top", "right", "bottom", "left"],
        "border-width" => &[
            "border-top-width",
            "border-right-width",
            "border-bottom-width",
            "border-left-width",
        ],
        "border-style" => &[
            "border-top-style",
            "border-right-style",
            "border-bottom-style",
            "border-left-style",
        ],
        "border-color" => &[
            "border-top-color",
            "border-right-color",
            "border-bottom-color",
            "border-left-color",
        ],
        "border-radius" => &[
            "border-top-left-radius",
            "border-top-right-radius",
            "border-bottom-right-radius",
            "border-bottom-left-radius",
        ],
        "gap" => &["row-gap", "column-gap"],
        "border" => &["border-width", "border-style", "border-color"],
        "border-top" => &["border-top-width", "border-top-style", "border-top-color"],
        "border-right" => &[
            "border-right-width",
            "border-right-style",
            "border-right-color",
        ],
        "border-bottom" => &[
            "border-bottom-width",
            "border-bottom-style",
            "border-bottom-color",
        ],
        "border-left" => &[
            "border-left-width",
            "border-left-style",
            "border-left-color",
        ],
        _ => return None,
    })
}

/// Every property a shorthand sets, through the shorthands it sets.
fn descendants(shorthand: &str) -> &'static [&'static str] {
    match shorthand {
        "border" => &[
            "border-top-width",
            "border-right-width",
            "border-bottom-width",
            "border-left-width",
            "border-width",
            "border-top-style",
            "border-right-style",
            "border-bottom-style",
            "border-left-style",
            "border-style",
            "border-top-color",
            "border-right-color",
            "border-bottom-color",
            "border-left-color",
            "border-color",
        ],
        other => longhands(other).unwrap_or(&[]),
    }
}

/// The shorthands in `SHORTHANDS` order that set `property` (excluding `property` itself).
fn parent_shorthands(property: &str) -> &'static [&'static str] {
    match property {
        "border-width" | "border-style" | "border-color" => &["border"],
        "border-top-width" => &["border", "border-top", "border-width"],
        "border-right-width" => &["border", "border-right", "border-width"],
        "border-bottom-width" => &["border", "border-bottom", "border-width"],
        "border-left-width" => &["border", "border-left", "border-width"],
        "border-top-style" => &["border", "border-top", "border-style"],
        "border-right-style" => &["border", "border-right", "border-style"],
        "border-bottom-style" => &["border", "border-bottom", "border-style"],
        "border-left-style" => &["border", "border-left", "border-style"],
        "border-top-color" => &["border", "border-top", "border-color"],
        "border-right-color" => &["border", "border-right", "border-color"],
        "border-bottom-color" => &["border", "border-bottom", "border-color"],
        "border-left-color" => &["border", "border-left", "border-color"],
        "border-top-left-radius"
        | "border-top-right-radius"
        | "border-bottom-right-radius"
        | "border-bottom-left-radius" => &["border-radius"],
        "margin-top" | "margin-right" | "margin-bottom" | "margin-left" => &["margin"],
        "padding-top" | "padding-right" | "padding-bottom" | "padding-left" => &["padding"],
        "top" | "right" | "bottom" | "left" => &["inset"],
        "row-gap" | "column-gap" => &["gap"],
        _ => &[],
    }
}

/// The value split at top-level whitespace, and at `/` when `slash` (kept as its own token).
fn tokens(value: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0usize;
    let mut quote = None;
    for c in value.chars() {
        if let Some(q) = quote {
            cur.push(c);
            if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' => {
                quote = Some(c);
                cur.push(c);
            }
            '(' => {
                depth += 1;
                cur.push(c);
            }
            ')' => {
                depth = depth.saturating_sub(1);
                cur.push(c);
            }
            '/' if depth == 0 => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
                out.push("/".into());
            }
            c if c.is_ascii_whitespace() && depth == 0 => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// One to four values given for four sides or corners.
fn four(values: &[String]) -> Option<[String; 4]> {
    let v = |i: usize| values[i].clone();
    Some(match values.len() {
        1 => [v(0), v(0), v(0), v(0)],
        2 => [v(0), v(1), v(0), v(1)],
        3 => [v(0), v(1), v(2), v(1)],
        4 => [v(0), v(1), v(2), v(3)],
        _ => return None,
    })
}

fn is_width(token: &str) -> bool {
    let t = token.to_ascii_lowercase();
    matches!(t.as_str(), "thin" | "medium" | "thick")
        || t.starts_with(|c: char| c.is_ascii_digit() || matches!(c, '.' | '+' | '-'))
            && !t.starts_with("--")
        || ["calc(", "min(", "max(", "clamp("]
            .iter()
            .any(|f| t.starts_with(f))
}

/// The longhand values of a shorthand's value, or `None` when the value cannot be split without
/// computing it (a `var()`, a comment, or a value the shorthand does not take).
fn expanded(shorthand: &str, value: &str) -> Option<Vec<String>> {
    let lower = value.to_ascii_lowercase();
    if lower.contains("var(")
        || lower.contains("env(")
        || lower.contains("attr(")
        || lower.contains("/*")
    {
        return None;
    }
    let names = longhands(shorthand)?;
    let t = tokens(value);
    if t.len() == 1 && WIDE.contains(&lower.trim()) {
        return Some(vec![t[0].clone(); names.len()]);
    }
    match shorthand {
        "border-radius" => {
            let at = t.iter().position(|x| x == "/");
            let (h, v) = match at {
                Some(i) => (&t[..i], Some(&t[i + 1..])),
                None => (&t[..], None),
            };
            if h.contains(&"/".to_string()) || v.is_some_and(|v| v.iter().any(|x| x == "/")) {
                return None;
            }
            let h = four(h)?;
            let v = match v {
                Some(v) => Some(four(v)?),
                None => None,
            };
            Some(
                (0..4)
                    .map(|i| match &v {
                        Some(v) if v[i] != h[i] => format!("{} {}", h[i], v[i]),
                        _ => h[i].clone(),
                    })
                    .collect(),
            )
        }
        "gap" => match t.as_slice() {
            [a] => Some(vec![a.clone(), a.clone()]),
            [a, b] => Some(vec![a.clone(), b.clone()]),
            _ => None,
        },
        "border" | "border-top" | "border-right" | "border-bottom" | "border-left" => {
            let (mut width, mut line, mut color) = (None, None, None);
            for x in &t {
                let slot = if LINE_STYLES.contains(&x.to_ascii_lowercase().as_str()) {
                    &mut line
                } else if is_width(x) {
                    &mut width
                } else if x == "/" {
                    return None;
                } else {
                    &mut color
                };
                if slot.replace(x.clone()).is_some() {
                    return None;
                }
            }
            if t.is_empty() {
                return None;
            }
            Some(vec![
                width.unwrap_or_else(|| "medium".into()),
                line.unwrap_or_else(|| "none".into()),
                color.unwrap_or_else(|| "currentcolor".into()),
            ])
        }
        _ => {
            if t.iter().any(|x| x == "/") {
                return None;
            }
            Some(four(&t)?.to_vec())
        }
    }
}

/// Writes each declaration of `shorthand` as its longhands, in its place and with its priority.
/// A declaration whose value cannot be split stays.
fn expand(style: &str, shorthand: &str) -> String {
    let Some(names) = longhands(shorthand) else {
        return style.to_string();
    };
    let mut s = style.to_string();
    for d in parse_decls(style).into_iter().rev() {
        if d.name != shorthand {
            continue;
        }
        let Some(values) = expanded(shorthand, &d.value) else {
            continue;
        };
        let bang = if d.important { " !important" } else { "" };
        let written: Vec<String> = names
            .iter()
            .zip(values)
            .map(|(n, v)| format!("{n}: {v}{bang}"))
            .collect();
        s.replace_range(d.start..d.content_end, &written.join("; "));
    }
    s
}

/// Sets or removes a property as [`set_property`] does, keeping the declared shorthands right:
/// a shorthand that sets the property is first written as its longhands, and setting or removing
/// a shorthand removes the longhands it sets (CANVAS-EL-013).
pub(crate) fn edit_property(style: &str, property: &str, value: Option<(&str, bool)>) -> String {
    let mut s = style.to_string();
    for &shorthand in parent_shorthands(property) {
        if parse_decls(&s).iter().any(|d| d.name == shorthand) {
            s = expand(&s, shorthand);
        }
    }
    for &longhand in descendants(property) {
        s = set_property(&s, longhand, None);
    }
    set_property(&s, property, value)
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
    fn canvas_el_013_shorthands_expand_for_a_longhand() {
        assert_eq!(
            edit_property("padding:8px", "padding-top", None),
            "padding-right: 8px; padding-bottom: 8px; padding-left: 8px"
        );
        assert_eq!(
            edit_property(
                "padding: 8px 4px; color: red",
                "padding-left",
                Some(("2px", false))
            ),
            "padding-top: 8px; padding-right: 4px; padding-bottom: 8px; padding-left: 2px; color: red"
        );
        assert_eq!(
            edit_property(
                "border-radius: 4px 8px / 2px",
                "border-top-left-radius",
                None
            ),
            "border-top-right-radius: 8px 2px; border-bottom-right-radius: 4px 2px; border-bottom-left-radius: 8px 2px"
        );
        assert_eq!(
            edit_property("border: 2px solid red", "border-top-width", None),
            "border-right-width: 2px; border-bottom-width: 2px; border-left-width: 2px; border-style: solid; border-color: red"
        );
        assert_eq!(
            edit_property("border: 1px solid red", "border-width", None),
            "border-style: solid; border-color: red"
        );
        assert_eq!(
            edit_property("margin: 0 !important", "margin-top", Some(("4px", false))),
            "margin-top: 4px; margin-right: 0 !important; margin-bottom: 0 !important; margin-left: 0 !important"
        );
        assert_eq!(
            edit_property("gap: 4px 8px", "row-gap", None),
            "column-gap: 8px"
        );
        // A shorthand set or removed takes its longhands with it.
        assert_eq!(
            edit_property(
                "padding-top: 2px; padding: 8px; padding-left: 1px",
                "padding",
                None
            ),
            ""
        );
        assert_eq!(
            edit_property(
                "padding-top: 2px; color: red",
                "padding",
                Some(("4px", false))
            ),
            "color: red; padding: 4px;"
        );
        // A value that cannot be split is kept; the longhand is written after it.
        assert_eq!(
            edit_property("padding: var(--p)", "padding-top", Some(("4px", false))),
            "padding: var(--p); padding-top: 4px;"
        );
        assert_eq!(
            edit_property("color: red", "padding-top", None),
            "color: red"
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
