//! CSS selectors on a frame's element tree (CANVAS-AGENT-013) and the reads that resolve them
//! (CANVAS-AGENT-014).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::json;

use super::doc::FrameDoc;
use super::error::{HtmlError, limits};
use super::tree::{Element, Namespace, NodeData, NodeId, Tree};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Combinator {
    Descendant,
    Child,
    Next,
    Subsequent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AttrOp {
    Equals,
    Includes,
    Dash,
    Prefix,
    Suffix,
    Substring,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Nth {
    Child,
    LastChild,
    OfType,
    LastOfType,
}

#[derive(Debug, Clone)]
enum Simple {
    Id(String),
    Class(String),
    Attr {
        name: String,
        test: Option<(AttrOp, String, bool)>,
    },
    Root,
    Empty,
    Nth {
        kind: Nth,
        a: i64,
        b: i64,
    },
    Only {
        of_type: bool,
    },
    Not(Vec<Complex>),
    Is(Vec<Complex>),
}

#[derive(Debug, Clone, Default)]
struct Compound {
    tag: Option<String>,
    simples: Vec<Simple>,
}

/// Compounds left to right; `combinators[i]` joins `compounds[i]` and `compounds[i + 1]`.
#[derive(Debug, Clone, Default)]
struct Complex {
    compounds: Vec<Compound>,
    combinators: Vec<Combinator>,
}

/// A parsed selector list.
#[derive(Debug, Clone)]
pub struct Selector {
    list: Vec<Complex>,
}

/// `select`'s result, without the caller's `revision`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Selected {
    pub elements: Vec<String>,
    pub total: usize,
    pub truncated: bool,
}

/// Stands for a comment: it separates tokens but is not whitespace.
const MARK: char = '\0';

fn invalid(message: impl Into<String>) -> HtmlError {
    HtmlError::new("invalid_selector", message)
}

fn unsupported(feature: &str) -> HtmlError {
    HtmlError::new(
        "unsupported_selector",
        format!("selectors do not support {feature}"),
    )
    .with_details(json!({ "feature": feature }))
}

const UNSUPPORTED_PSEUDO: [&str; 62] = [
    "active",
    "any-link",
    "autofill",
    "blank",
    "checked",
    "closed",
    "current",
    "default",
    "defined",
    "dir",
    "disabled",
    "enabled",
    "first",
    "focus",
    "focus-visible",
    "focus-within",
    "fullscreen",
    "future",
    "has",
    "host",
    "host-context",
    "hover",
    "in-range",
    "indeterminate",
    "invalid",
    "lang",
    "left",
    "link",
    "local-link",
    "modal",
    "muted",
    "nth-col",
    "nth-last-col",
    "open",
    "optional",
    "out-of-range",
    "past",
    "paused",
    "picture-in-picture",
    "placeholder-shown",
    "playing",
    "popover-open",
    "read-only",
    "read-write",
    "required",
    "right",
    "scope",
    "seeking",
    "stalled",
    "state",
    "target",
    "target-current",
    "target-within",
    "user-invalid",
    "user-valid",
    "valid",
    "visited",
    "volume-locked",
    "buffering",
    "-webkit-any",
    "-webkit-any-link",
    "-webkit-autofill",
];

/// Pseudo-elements a single colon also names.
const LEGACY_PSEUDO_ELEMENTS: [&str; 4] = ["before", "after", "first-line", "first-letter"];

struct Parser {
    c: Vec<char>,
    i: usize,
}

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n')
}

fn is_name_start(c: char) -> bool {
    c.is_ascii_alphabetic() || c == '_' || !c.is_ascii()
}

fn is_name(c: char) -> bool {
    is_name_start(c) || c.is_ascii_digit() || c == '-'
}

impl Parser {
    fn new(s: &str) -> Self {
        // Preprocessing as CSS Syntax: newlines, NUL; then comments become marks.
        let raw: Vec<char> = s
            .replace("\r\n", "\n")
            .chars()
            .map(|c| match c {
                '\r' | '\x0c' => '\n',
                '\0' => '\u{fffd}',
                c => c,
            })
            .collect();
        let mut c = Vec::with_capacity(raw.len());
        let mut i = 0;
        let mut quote: Option<char> = None;
        while i < raw.len() {
            let ch = raw[i];
            if ch == '\\' {
                c.push(ch);
                if let Some(&n) = raw.get(i + 1) {
                    c.push(n);
                }
                i += 2;
                continue;
            }
            if let Some(q) = quote {
                if ch == q || ch == '\n' {
                    quote = None;
                }
            } else if ch == '"' || ch == '\'' {
                quote = Some(ch);
            } else if ch == '/' && raw.get(i + 1) == Some(&'*') {
                let mut j = i + 2;
                while j < raw.len() && !(raw[j] == '*' && raw.get(j + 1) == Some(&'/')) {
                    j += 1;
                }
                c.push(MARK);
                i = (j + 2).min(raw.len());
                continue;
            }
            c.push(ch);
            i += 1;
        }
        Parser { c, i: 0 }
    }

    fn peek(&self) -> Option<char> {
        self.c.get(self.i).copied()
    }

    fn peek_at(&self, k: usize) -> Option<char> {
        self.c.get(self.i + k).copied()
    }

    /// Skips whitespace and comments; whether there was whitespace.
    fn ws(&mut self) -> bool {
        let mut seen = false;
        while let Some(c) = self.peek() {
            if is_ws(c) {
                seen = true;
            } else if c != MARK {
                break;
            }
            self.i += 1;
        }
        seen
    }

    fn marks(&mut self) {
        while self.peek() == Some(MARK) {
            self.i += 1;
        }
    }

    fn valid_escape(&self, k: usize) -> bool {
        self.peek_at(k) == Some('\\') && self.peek_at(k + 1) != Some('\n')
    }

    fn starts_ident(&self) -> bool {
        match self.peek() {
            Some('-') => {
                matches!(self.peek_at(1), Some(c) if is_name_start(c) || c == '-')
                    || self.valid_escape(1)
            }
            Some(c) if is_name_start(c) => true,
            Some('\\') => self.valid_escape(0),
            _ => false,
        }
    }

    fn escape(&mut self) -> char {
        // At the character after `\`.
        let mut hex = String::new();
        while hex.len() < 6 {
            match self.peek() {
                Some(c) if c.is_ascii_hexdigit() => {
                    hex.push(c);
                    self.i += 1;
                }
                _ => break,
            }
        }
        if hex.is_empty() {
            return match self.peek() {
                Some(c) => {
                    self.i += 1;
                    c
                }
                None => '\u{fffd}',
            };
        }
        if self.peek().is_some_and(is_ws) {
            self.i += 1;
        }
        let v = u32::from_str_radix(&hex, 16).unwrap_or(0);
        if v == 0 {
            '\u{fffd}'
        } else {
            char::from_u32(v).unwrap_or('\u{fffd}')
        }
    }

    fn ident(&mut self) -> Result<String, HtmlError> {
        if !self.starts_ident() {
            return Err(invalid("expected a name"));
        }
        self.name()
    }

    fn name(&mut self) -> Result<String, HtmlError> {
        let mut out = String::new();
        loop {
            match self.peek() {
                Some('\\') if self.valid_escape(0) => {
                    self.i += 1;
                    out.push(self.escape());
                }
                Some(c) if is_name(c) => {
                    out.push(c);
                    self.i += 1;
                }
                _ => break,
            }
        }
        if out.is_empty() {
            Err(invalid("expected a name"))
        } else {
            Ok(out)
        }
    }

    fn string(&mut self) -> Result<String, HtmlError> {
        let q = self.peek().unwrap_or('"');
        self.i += 1;
        let mut out = String::new();
        loop {
            match self.peek() {
                None => return Err(invalid("a string is not closed")),
                Some('\n') => return Err(invalid("a string has a line break")),
                Some('\\') => {
                    self.i += 1;
                    match self.peek() {
                        Some('\n') => self.i += 1,
                        None => {}
                        Some(_) => out.push(self.escape()),
                    }
                }
                Some(c) => {
                    self.i += 1;
                    if c == q {
                        return Ok(out);
                    }
                    out.push(c);
                }
            }
        }
    }

    // spec: `:is()` and `:where()` lists are parsed strictly (no forgiving parsing), and an
    // unclosed bracket, parenthesis or string is invalid_selector.
    fn list(&mut self, nested: bool) -> Result<Vec<Complex>, HtmlError> {
        let mut list = vec![self.complex()?];
        loop {
            self.ws();
            match self.peek() {
                Some(',') => {
                    self.i += 1;
                    list.push(self.complex()?);
                }
                Some(')') if nested => return Ok(list),
                None if !nested => return Ok(list),
                None => return Err(invalid("a parenthesis is not closed")),
                Some(c) => return Err(invalid(format!("unexpected {c:?}"))),
            }
        }
    }

    fn complex(&mut self) -> Result<Complex, HtmlError> {
        self.ws();
        let mut out = Complex::default();
        out.compounds.push(self.compound()?);
        loop {
            let space = self.ws();
            let comb = match self.peek() {
                Some('>') => Combinator::Child,
                Some('+') => Combinator::Next,
                Some('~') => Combinator::Subsequent,
                Some('|') if self.peek_at(1) == Some('|') => {
                    return Err(unsupported("the column combinator (||)"));
                }
                Some(',' | ')') | None => return Ok(out),
                Some(_) if space => {
                    out.combinators.push(Combinator::Descendant);
                    out.compounds.push(self.compound()?);
                    continue;
                }
                Some(c) => return Err(invalid(format!("unexpected {c:?}"))),
            };
            self.i += 1;
            self.ws();
            out.combinators.push(comb);
            out.compounds.push(self.compound()?);
        }
    }

    fn namespace_check(&self) -> Result<(), HtmlError> {
        if self.peek() == Some('|') && self.peek_at(1) != Some('=') && self.peek_at(1) != Some('|')
        {
            return Err(unsupported("namespace prefixes (|)"));
        }
        Ok(())
    }

    fn compound(&mut self) -> Result<Compound, HtmlError> {
        let mut out = Compound::default();
        let mut parts = 0;
        if self.peek() == Some('|') && self.peek_at(1) != Some('|') {
            return Err(unsupported("namespace prefixes (|)"));
        }
        if self.peek() == Some('*') {
            self.i += 1;
            self.namespace_check()?;
            parts += 1;
        } else if self.starts_ident() {
            out.tag = Some(self.name()?);
            self.namespace_check()?;
            parts += 1;
        }
        loop {
            let save = self.i;
            self.marks();
            match self.peek() {
                Some('#') => {
                    self.i += 1;
                    out.simples.push(Simple::Id(self.ident()?));
                }
                Some('.') => {
                    self.i += 1;
                    out.simples.push(Simple::Class(self.ident()?));
                }
                Some('[') => {
                    self.i += 1;
                    out.simples.push(self.attribute()?);
                }
                Some(':') => {
                    self.i += 1;
                    out.simples.push(self.pseudo()?);
                }
                _ => {
                    self.i = save;
                    break;
                }
            }
            parts += 1;
        }
        if parts == 0 {
            return Err(match self.peek() {
                None => invalid("a selector is missing"),
                Some(c) => invalid(format!("unexpected {c:?}")),
            });
        }
        Ok(out)
    }

    fn attribute(&mut self) -> Result<Simple, HtmlError> {
        self.ws();
        if self.peek() == Some('*') || self.peek() == Some('|') {
            return Err(unsupported("namespace prefixes (|)"));
        }
        let name = self.ident()?;
        self.namespace_check()?;
        self.ws();
        let op = match (self.peek(), self.peek_at(1)) {
            (Some(']'), _) => {
                self.i += 1;
                return Ok(Simple::Attr { name, test: None });
            }
            (Some('='), _) => {
                self.i += 1;
                AttrOp::Equals
            }
            (Some(c), Some('=')) => {
                let op = match c {
                    '~' => AttrOp::Includes,
                    '|' => AttrOp::Dash,
                    '^' => AttrOp::Prefix,
                    '$' => AttrOp::Suffix,
                    '*' => AttrOp::Substring,
                    _ => {
                        return Err(invalid(format!(
                            "unexpected {c:?} in an attribute selector"
                        )));
                    }
                };
                self.i += 2;
                op
            }
            (None, _) => return Err(invalid("an attribute selector is not closed")),
            (Some(c), _) => {
                return Err(invalid(format!(
                    "unexpected {c:?} in an attribute selector"
                )));
            }
        };
        self.ws();
        let quoted = matches!(self.peek(), Some('"' | '\''));
        let value = match self.peek() {
            Some('"' | '\'') => self.string()?,
            _ => self.ident()?,
        };
        let space = self.ws();
        let mut fold = false;
        if let Some(c) = self.peek()
            && c != ']'
        {
            let flag = self.ident()?;
            if !space && !quoted {
                return Err(invalid("an attribute flag needs a space before it"));
            }
            fold = match flag.to_ascii_lowercase().as_str() {
                "i" => true,
                "s" => false,
                _ => return Err(invalid(format!("unknown attribute flag {flag:?}"))),
            };
            self.ws();
        }
        if self.peek() != Some(']') {
            return Err(invalid("an attribute selector is not closed"));
        }
        self.i += 1;
        Ok(Simple::Attr {
            name,
            test: Some((op, value, fold)),
        })
    }

    /// Up to the `)` that closes the argument, which is consumed.
    fn argument(&mut self) -> Result<String, HtmlError> {
        let start = self.i;
        let mut depth = 0;
        while let Some(c) = self.peek() {
            match c {
                '(' => depth += 1,
                ')' if depth == 0 => {
                    let s: String = self.c[start..self.i]
                        .iter()
                        .map(|&c| if c == MARK { ' ' } else { c })
                        .collect();
                    self.i += 1;
                    return Ok(s);
                }
                ')' => depth -= 1,
                '\\' => self.i += 1,
                _ => {}
            }
            self.i += 1;
        }
        Err(invalid("a parenthesis is not closed"))
    }

    fn pseudo(&mut self) -> Result<Simple, HtmlError> {
        if self.peek() == Some(':') {
            self.i += 1;
            let name = self.name().unwrap_or_default();
            return Err(unsupported(&format!("pseudo-elements (::{name})")));
        }
        let name = self.ident()?.to_ascii_lowercase();
        if self.peek() == Some('(') {
            self.i += 1;
            let kind = match name.as_str() {
                "nth-child" => Nth::Child,
                "nth-last-child" => Nth::LastChild,
                "nth-of-type" => Nth::OfType,
                "nth-last-of-type" => Nth::LastOfType,
                "not" | "is" | "where" => {
                    let list = self.list(true)?;
                    self.i += 1;
                    return Ok(if name == "not" {
                        Simple::Not(list)
                    } else {
                        Simple::Is(list)
                    });
                }
                n if UNSUPPORTED_PSEUDO.contains(&n) => {
                    return Err(unsupported(&format!(":{n}()")));
                }
                // spec: an unknown pseudo-class does not parse (invalid_selector); only known ones
                // the grammar leaves out are unsupported_selector.
                n => return Err(invalid(format!("unknown pseudo-class :{n}()"))),
            };
            let arg = self.argument()?;
            let (a, b) = an_plus_b(&arg, &name)?;
            return Ok(Simple::Nth { kind, a, b });
        }
        Ok(match name.as_str() {
            "root" => Simple::Root,
            "empty" => Simple::Empty,
            "first-child" => Simple::Nth {
                kind: Nth::Child,
                a: 0,
                b: 1,
            },
            "last-child" => Simple::Nth {
                kind: Nth::LastChild,
                a: 0,
                b: 1,
            },
            "first-of-type" => Simple::Nth {
                kind: Nth::OfType,
                a: 0,
                b: 1,
            },
            "last-of-type" => Simple::Nth {
                kind: Nth::LastOfType,
                a: 0,
                b: 1,
            },
            "only-child" => Simple::Only { of_type: false },
            "only-of-type" => Simple::Only { of_type: true },
            n if LEGACY_PSEUDO_ELEMENTS.contains(&n) => {
                return Err(unsupported(&format!("pseudo-elements (:{n})")));
            }
            n if UNSUPPORTED_PSEUDO.contains(&n) => return Err(unsupported(&format!(":{n}"))),
            n => return Err(invalid(format!("unknown pseudo-class :{n}"))),
        })
    }
}

fn digits(s: &str) -> Option<i64> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // Clamped as browsers clamp large integers.
    Some(
        s.parse::<i64>()
            .unwrap_or(i64::from(i32::MAX))
            .min(i64::from(i32::MAX)),
    )
}

/// `an+b` (CSS Syntax's micro-syntax), or `… of S` refused as unsupported.
fn an_plus_b(arg: &str, name: &str) -> Result<(i64, i64), HtmlError> {
    let bad = || invalid(format!("{arg:?} is not an an+b expression in :{name}()"));
    let s = arg.trim_matches(is_ws).to_ascii_lowercase();
    // `… of S`
    if s.split(is_ws).any(|w| w == "of") {
        if matches!(name, "nth-child" | "nth-last-child") {
            return Err(unsupported(&format!(":{name}(… of S)")));
        }
        return Err(bad());
    }
    match s.as_str() {
        "odd" => return Ok((2, 1)),
        "even" => return Ok((2, 0)),
        _ => {}
    }
    let Some(n_at) = s.find('n') else {
        let (sign, rest) = match s.as_bytes().first() {
            Some(b'+') => (1, &s[1..]),
            Some(b'-') => (-1, &s[1..]),
            _ => (1, s.as_str()),
        };
        return digits(rest).map(|b| (0, sign * b)).ok_or_else(bad);
    };
    let head = &s[..n_at];
    let a = match head {
        "" | "+" => 1,
        "-" => -1,
        h => {
            let (sign, rest) = match h.as_bytes()[0] {
                b'+' => (1, &h[1..]),
                b'-' => (-1, &h[1..]),
                _ => (1, h),
            };
            sign * digits(rest).ok_or_else(bad)?
        }
    };
    let tail = &s[n_at + 1..];
    if tail.is_empty() {
        return Ok((a, 0));
    }
    let t = tail.trim_start_matches(is_ws);
    let (sign, rest) = match t.as_bytes()[0] {
        b'+' => (1, &t[1..]),
        b'-' => (-1, &t[1..]),
        _ => return Err(bad()),
    };
    let spaced = rest.starts_with(is_ws);
    let rest = rest.trim_start_matches(is_ws);
    if rest.starts_with(['+', '-']) || (spaced && rest.is_empty()) {
        return Err(bad());
    }
    let b = digits(rest).ok_or_else(bad)?;
    Ok((a, sign * b))
}

impl Selector {
    /// Parses a selector list.
    ///
    /// # Errors
    ///
    /// `invalid_value` outside 1–1,000 characters, `invalid_selector` when it does not parse,
    /// `unsupported_selector` naming a feature the grammar leaves out.
    pub fn parse(s: &str) -> Result<Self, HtmlError> {
        let n = s.chars().count();
        if n == 0 || n > limits::SELECTOR_CHARS {
            return Err(HtmlError::invalid_value(
                "a selector must be 1–1,000 characters",
            ));
        }
        let mut p = Parser::new(s);
        let list = p.list(false)?;
        Ok(Selector { list })
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Matched,
    RestartFromLaterSibling,
    RestartFromDescendant,
    NotGlobally,
}

struct Matcher<'a> {
    doc: &'a FrameDoc,
    tree: &'a Tree,
    /// Sibling positions, made on first need.
    positions: std::cell::OnceCell<Positions>,
}

impl<'a> Matcher<'a> {
    fn new(doc: &'a FrameDoc) -> Self {
        Matcher {
            doc,
            tree: &doc.tree,
            positions: std::cell::OnceCell::new(),
        }
    }

    fn positions(&self) -> &Positions {
        self.positions.get_or_init(|| Positions::of(self.tree))
    }
}

/// Every element's place among its element siblings, 1-based, for the structural
/// pseudo-classes and the sibling combinators in linear time.
#[derive(Default)]
struct Positions {
    prev: Vec<Option<NodeId>>,
    index: Vec<usize>,
    count: Vec<usize>,
    type_index: Vec<usize>,
    type_count: Vec<usize>,
}

impl Positions {
    fn of(tree: &Tree) -> Self {
        let len = tree.nodes.len();
        let mut p = Positions {
            prev: vec![None; len],
            index: vec![1; len],
            count: vec![1; len],
            type_index: vec![1; len],
            type_count: vec![1; len],
        };
        for parent in 0..len {
            let Ok(parent) = NodeId::try_from(parent) else {
                break;
            };
            let els: Vec<NodeId> = tree.element_children(parent).collect();
            if els.is_empty() {
                continue;
            }
            let mut seen: BTreeMap<(&str, &str), usize> = BTreeMap::new();
            let mut before: Option<NodeId> = None;
            for (i, &n) in els.iter().enumerate() {
                let e = tree.el(n);
                let k = seen.entry((e.ns.as_str(), e.name.as_str())).or_insert(0);
                *k += 1;
                let x = n as usize;
                p.prev[x] = before;
                p.index[x] = i + 1;
                p.count[x] = els.len();
                p.type_index[x] = *k;
                before = Some(n);
            }
            for &n in &els {
                let e = tree.el(n);
                p.type_count[n as usize] = seen[&(e.ns.as_str(), e.name.as_str())];
            }
        }
        p
    }
}

fn nth_matches(a: i64, b: i64, index: i64) -> bool {
    // index is 1-based: is there n ≥ 0 with a·n + b = index?
    if a == 0 {
        return index == b;
    }
    let d = index - b;
    d % a == 0 && d / a >= 0
}

impl Matcher<'_> {
    fn attr_value(&self, n: NodeId, e: &Element, name: &str) -> Option<String> {
        let html = e.ns == Namespace::Html;
        let eq = |stored: &str| {
            if html {
                stored.eq_ignore_ascii_case(name)
            } else {
                stored == name
            }
        };
        if eq("data-uo-id") {
            let id = e.id;
            return (id != 0).then(|| self.doc.id_of(n));
        }
        self.tree
            .el_attrs(e)
            .iter()
            .find(|a| a.prefix.as_str().is_none() && eq(&a.name))
            .map(|a| a.value.clone())
    }

    // spec: attribute values match case-sensitively as written (HTML's case-insensitive
    // attribute list does not fold them). Ids and classes do too, but in a quirks-mode document,
    // where they match ASCII case-insensitively, as in Chromium and the DOM standard.
    fn simple(&self, s: &Simple, n: NodeId) -> bool {
        let tree = self.tree;
        let e = tree.el(n);
        let quirks = tree.quirks == super::tree::Quirks::Quirks;
        let same = |a: &str, b: &str| {
            if quirks {
                a.eq_ignore_ascii_case(b)
            } else {
                a == b
            }
        };
        match s {
            Simple::Id(id) => tree.attr(n, "id").is_some_and(|v| same(v, id)),
            Simple::Class(c) => tree.attr(n, "class").is_some_and(|v| {
                v.split(|ch: char| ch.is_ascii_whitespace())
                    .any(|w| same(w, c))
            }),
            Simple::Attr { name, test } => {
                let Some(v) = self.attr_value(n, e, name) else {
                    return false;
                };
                let Some((op, want, fold)) = test else {
                    return true;
                };
                let (v, want) = if *fold {
                    (v.to_ascii_lowercase(), want.to_ascii_lowercase())
                } else {
                    (v, want.clone())
                };
                match op {
                    AttrOp::Equals => v == want,
                    AttrOp::Includes => {
                        !want.is_empty()
                            && !want.contains(|c: char| c.is_ascii_whitespace())
                            && v.split(|c: char| c.is_ascii_whitespace())
                                .any(|w| w == want)
                    }
                    AttrOp::Dash => {
                        v == want || v.strip_prefix(&want).is_some_and(|r| r.starts_with('-'))
                    }
                    AttrOp::Prefix => !want.is_empty() && v.starts_with(&want),
                    AttrOp::Suffix => !want.is_empty() && v.ends_with(&want),
                    AttrOp::Substring => !want.is_empty() && v.contains(&want),
                }
            }
            Simple::Root => tree.root() == Some(n),
            Simple::Empty => tree
                .node(n)
                .children
                .iter()
                .all(|&c| match &tree.node(c).data {
                    NodeData::Element(_) => false,
                    NodeData::Text(ti) => tree.texts[*ti as usize].text.is_empty(),
                    _ => true,
                }),
            Simple::Nth { kind, a, b } => {
                let pos = self.positions();
                let x = n as usize;
                let index = match kind {
                    Nth::Child => pos.index[x],
                    Nth::LastChild => pos.count[x] + 1 - pos.index[x],
                    Nth::OfType => pos.type_index[x],
                    Nth::LastOfType => pos.type_count[x] + 1 - pos.type_index[x],
                };
                nth_matches(*a, *b, i64::try_from(index).unwrap_or(i64::MAX))
            }
            Simple::Only { of_type } => {
                let pos = self.positions();
                if *of_type {
                    pos.type_count[n as usize] == 1
                } else {
                    pos.count[n as usize] == 1
                }
            }
            Simple::Not(list) => !self.list(list, n),
            Simple::Is(list) => self.list(list, n),
        }
    }

    fn compound(&self, c: &Compound, n: NodeId) -> bool {
        let e = self.tree.el(n);
        if let Some(tag) = &c.tag {
            let ok = if e.ns == Namespace::Html {
                tag.eq_ignore_ascii_case(&e.name)
            } else {
                *tag == e.name
            };
            if !ok {
                return false;
            }
        }
        c.simples.iter().all(|s| self.simple(s, n))
    }

    /// Right-to-left matching with the restart rules browsers use to avoid backtracking blowups.
    fn complex_at(&self, cx: &Complex, i: usize, n: NodeId) -> Outcome {
        if !self.compound(&cx.compounds[i], n) {
            return Outcome::RestartFromLaterSibling;
        }
        if i == 0 {
            return Outcome::Matched;
        }
        let comb = cx.combinators[i - 1];
        let not_found = match comb {
            Combinator::Next | Combinator::Subsequent => Outcome::RestartFromDescendant,
            Combinator::Child | Combinator::Descendant => Outcome::NotGlobally,
        };
        let tree = self.tree;
        let mut cur = n;
        loop {
            let next = match comb {
                Combinator::Child | Combinator::Descendant => tree.parent_element(cur),
                Combinator::Next | Combinator::Subsequent => self.positions().prev[cur as usize],
            };
            let Some(next) = next else {
                return not_found;
            };
            cur = next;
            let r = self.complex_at(cx, i - 1, cur);
            match (r, comb) {
                (Outcome::Matched | Outcome::NotGlobally, _)
                | (_, Combinator::Next)
                | (Outcome::RestartFromDescendant, Combinator::Subsequent) => return r,
                (_, Combinator::Child) => return Outcome::RestartFromDescendant,
                _ => {}
            }
        }
    }

    fn list(&self, list: &[Complex], n: NodeId) -> bool {
        list.iter()
            .any(|cx| self.complex_at(cx, cx.compounds.len() - 1, n) == Outcome::Matched)
    }
}

impl FrameDoc {
    /// The elements under `root` (default the document; the root itself can match) that match
    /// a parsed selector, in document order.
    pub fn select_nodes(&self, selector: &Selector, root: Option<NodeId>) -> Vec<NodeId> {
        let m = Matcher::new(self);
        let Some(start) = root.or_else(|| self.tree.root()) else {
            return Vec::new();
        };
        self.tree
            .elements_from(start)
            .filter(|&n| m.list(&selector.list, n))
            .collect()
    }

    /// `select` (CANVAS-AGENT-014).
    ///
    /// # Errors
    ///
    /// The selector's errors (see [`Selector::parse`]), `invalid_value` for a limit outside
    /// 1–10,000.
    pub fn select(
        &self,
        selector: &str,
        root: Option<NodeId>,
        limit: Option<i64>,
    ) -> Result<Selected, HtmlError> {
        let limit = match limit {
            None => limits::SELECT_DEFAULT_LIMIT,
            Some(l) if super::reads::bounded(l, limits::SELECT_LIMIT).is_some() => {
                super::reads::bounded(l, limits::SELECT_LIMIT).unwrap_or(1)
            }
            Some(_) => return Err(HtmlError::invalid_value("limit must be 1–10,000")),
        };
        let sel = Selector::parse(selector)?;
        let all = self.select_nodes(&sel, root);
        Ok(Selected {
            total: all.len(),
            truncated: all.len() > limit,
            elements: all.iter().take(limit).map(|&n| self.id_of(n)).collect(),
        })
    }

    /// `matches` (CANVAS-AGENT-014).
    ///
    /// # Errors
    ///
    /// The selector's errors (see [`Selector::parse`]).
    pub fn matches(&self, node: NodeId, selector: &str) -> Result<bool, HtmlError> {
        let sel = Selector::parse(selector)?;
        Ok(self.matches_parsed(node, &sel))
    }

    /// Whether an element matches a parsed selector.
    pub fn matches_parsed(&self, node: NodeId, selector: &Selector) -> bool {
        Matcher::new(self).list(&selector.list, node)
    }
}
