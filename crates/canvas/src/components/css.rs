//! A CSS reader: the tokenizer of CSS Syntax Level 3 (§4), the rule structure of a stylesheet
//! (§5, with `@media`, `@supports`, `@container` and `@layer` blocks read as nested rules and
//! every other at-rule kept as written), declarations, and selectors cut into compounds.
//!
//! Every text it hands back is a slice of the sheet as written with its comments taken out, so a
//! rule kept is the rule its author wrote. Nothing here recurses: nested blocks are read with an
//! explicit stack, so no sheet can overflow the call stack.

use std::collections::BTreeSet;

/// What a token is (CSS Syntax 3, §4).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TokenKind {
    Whitespace,
    /// `/* … */`; `closed` is false for one that runs to the end of the sheet.
    Comment {
        closed: bool,
    },
    Ident,
    Function,
    AtKeyword,
    /// `#name`; `id` when the name would start an identifier.
    Hash {
        id: bool,
    },
    /// A string; `closed` is false for one that runs to the end of the sheet.
    String {
        closed: bool,
    },
    /// A string cut by a new line.
    BadString,
    Url,
    BadUrl,
    Delim(char),
    Number,
    Percentage,
    Dimension,
    Cdo,
    Cdc,
    Colon,
    Semicolon,
    Comma,
    OpenSquare,
    CloseSquare,
    OpenParen,
    CloseParen,
    OpenCurly,
    CloseCurly,
}

/// One token: its kind, its byte span in the text, and for names, strings and URLs its value
/// with escapes resolved (`.hover\:bg-red` names `hover:bg-red`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Token {
    pub kind: TokenKind,
    pub start: usize,
    pub end: usize,
    pub value: String,
}

struct Reader<'a> {
    text: &'a str,
    at: usize,
}

impl Reader<'_> {
    #[inline]
    fn peek(&self, ahead: usize) -> Option<char> {
        let rest = &self.text.as_bytes()[self.at..];
        if ahead == 0 {
            let &b = rest.first()?;
            return if b < 0x80 {
                Some(b as char)
            } else {
                self.text[self.at..].chars().next()
            };
        }
        self.text[self.at..].chars().nth(ahead)
    }

    #[inline]
    fn offset(&self) -> usize {
        self.at
    }

    #[inline]
    fn next(&mut self) -> Option<char> {
        let rest = &self.text.as_bytes()[self.at..];
        let &b = rest.first()?;
        if b < 0x80 {
            self.at += 1;
            Some(b as char)
        } else {
            let c = self.text[self.at..].chars().next()?;
            self.at += c.len_utf8();
            Some(c)
        }
    }

    fn starts_ident(&self, from: usize) -> bool {
        starts_ident(self.peek(from), self.peek(from + 1), self.peek(from + 2))
    }

    fn starts_number(&self) -> bool {
        let (a, b, c) = (self.peek(0), self.peek(1), self.peek(2));
        match a {
            Some('+' | '-') => {
                b.is_some_and(|b| b.is_ascii_digit())
                    || (b == Some('.') && c.is_some_and(|c| c.is_ascii_digit()))
            }
            Some('.') => b.is_some_and(|b| b.is_ascii_digit()),
            Some(a) => a.is_ascii_digit(),
            None => false,
        }
    }

    /// After a `\` that starts a valid escape: the code point it stands for.
    fn escape(&mut self) -> char {
        let Some(c) = self.next() else {
            return '\u{FFFD}';
        };
        if !c.is_ascii_hexdigit() {
            return c;
        }
        let mut hex = String::from(c);
        while hex.len() < 6 && self.peek(0).is_some_and(|c| c.is_ascii_hexdigit()) {
            hex.push(self.next().unwrap_or('0'));
        }
        if self.peek(0).is_some_and(is_whitespace) {
            self.next();
        }
        u32::from_str_radix(&hex, 16)
            .ok()
            .filter(|&n| n != 0)
            .and_then(char::from_u32)
            .unwrap_or('\u{FFFD}')
    }

    fn name(&mut self) -> String {
        let mut name = String::new();
        loop {
            match self.peek(0) {
                Some(c) if is_name(c) => {
                    name.push(c);
                    self.next();
                }
                Some('\\') if valid_escape(Some('\\'), self.peek(1)) => {
                    self.next();
                    name.push(self.escape());
                }
                _ => return name,
            }
        }
    }

    fn number(&mut self) {
        if matches!(self.peek(0), Some('+' | '-')) {
            self.next();
        }
        let digits = |r: &mut Self| {
            while r.peek(0).is_some_and(|c| c.is_ascii_digit()) {
                r.next();
            }
        };
        digits(self);
        if self.peek(0) == Some('.') && self.peek(1).is_some_and(|c| c.is_ascii_digit()) {
            self.next();
            digits(self);
        }
        if matches!(self.peek(0), Some('e' | 'E')) {
            let sign = matches!(self.peek(1), Some('+' | '-'));
            let digit_at = if sign { 2 } else { 1 };
            if self.peek(digit_at).is_some_and(|c| c.is_ascii_digit()) {
                self.next();
                if sign {
                    self.next();
                }
                digits(self);
            }
        }
    }

    fn string(&mut self, quote: char) -> (TokenKind, String) {
        let mut value = String::new();
        loop {
            match self.peek(0) {
                None => return (TokenKind::String { closed: false }, value),
                Some(c) if c == quote => {
                    self.next();
                    return (TokenKind::String { closed: true }, value);
                }
                Some('\n' | '\r' | '\u{c}') => return (TokenKind::BadString, value),
                Some('\\') => {
                    self.next();
                    match self.peek(0) {
                        None => {}
                        Some('\n' | '\u{c}') => {
                            self.next();
                        }
                        Some('\r') => {
                            self.next();
                            if self.peek(0) == Some('\n') {
                                self.next();
                            }
                        }
                        Some(_) => value.push(self.escape()),
                    }
                }
                Some(c) => {
                    value.push(c);
                    self.next();
                }
            }
        }
    }

    fn bad_url_rest(&mut self) {
        while let Some(c) = self.next() {
            if c == ')' {
                return;
            }
            if c == '\\' && valid_escape(Some('\\'), self.peek(0)) {
                self.escape();
            }
        }
    }

    fn url(&mut self) -> (TokenKind, String) {
        let mut value = String::new();
        while self.peek(0).is_some_and(is_whitespace) {
            self.next();
        }
        loop {
            match self.next() {
                None | Some(')') => return (TokenKind::Url, value),
                Some(c) if is_whitespace(c) => {
                    while self.peek(0).is_some_and(is_whitespace) {
                        self.next();
                    }
                    if matches!(self.peek(0), None | Some(')')) {
                        self.next();
                        return (TokenKind::Url, value);
                    }
                    self.bad_url_rest();
                    return (TokenKind::BadUrl, value);
                }
                Some('"' | '\'' | '(') => {
                    self.bad_url_rest();
                    return (TokenKind::BadUrl, value);
                }
                Some(c) if is_non_printable(c) => {
                    self.bad_url_rest();
                    return (TokenKind::BadUrl, value);
                }
                Some('\\') => {
                    if valid_escape(Some('\\'), self.peek(0)) {
                        value.push(self.escape());
                    } else {
                        self.bad_url_rest();
                        return (TokenKind::BadUrl, value);
                    }
                }
                Some(c) => value.push(c),
            }
        }
    }

    fn ident_like(&mut self) -> (TokenKind, String) {
        let name = self.name();
        if name.eq_ignore_ascii_case("url") && self.peek(0) == Some('(') {
            self.next();
            let mut ahead = 0;
            while self.peek(ahead).is_some_and(is_whitespace) {
                ahead += 1;
            }
            if matches!(self.peek(ahead), Some('"' | '\'')) {
                return (TokenKind::Function, name);
            }
            return self.url();
        }
        if self.peek(0) == Some('(') {
            self.next();
            return (TokenKind::Function, name);
        }
        (TokenKind::Ident, name)
    }

    fn numeric(&mut self) -> TokenKind {
        self.number();
        if self.starts_ident(0) {
            self.name();
            TokenKind::Dimension
        } else if self.peek(0) == Some('%') {
            self.next();
            TokenKind::Percentage
        } else {
            TokenKind::Number
        }
    }

    fn token(&mut self) -> Option<Token> {
        let start = self.offset();
        let c = self.peek(0)?;
        let mut value = String::new();
        let kind = if c == '/' && self.peek(1) == Some('*') {
            self.at += 2;
            let mut closed = false;
            while let Some(c) = self.next() {
                if c == '*' && self.peek(0) == Some('/') {
                    self.next();
                    closed = true;
                    break;
                }
            }
            TokenKind::Comment { closed }
        } else if is_whitespace(c) {
            while self.peek(0).is_some_and(is_whitespace) {
                self.next();
            }
            TokenKind::Whitespace
        } else if c == '"' || c == '\'' {
            self.next();
            let (kind, v) = self.string(c);
            value = v;
            kind
        } else if c == '#' {
            if self.peek(1).is_some_and(is_name) || valid_escape(self.peek(1), self.peek(2)) {
                self.next();
                let id = self.starts_ident(0);
                value = self.name();
                TokenKind::Hash { id }
            } else {
                self.next();
                TokenKind::Delim('#')
            }
        } else if self.starts_number() {
            self.numeric()
        } else if c == '-' && self.peek(1) == Some('-') && self.peek(2) == Some('>') {
            self.at += 3;
            TokenKind::Cdc
        } else if c == '<'
            && self.peek(1) == Some('!')
            && self.peek(2) == Some('-')
            && self.peek(3) == Some('-')
        {
            self.at += 4;
            TokenKind::Cdo
        } else if c == '@' && self.starts_ident(1) {
            self.next();
            value = self.name();
            TokenKind::AtKeyword
        } else if self.starts_ident(0) {
            let (kind, v) = self.ident_like();
            value = v;
            kind
        } else {
            self.next();
            match c {
                '(' => TokenKind::OpenParen,
                ')' => TokenKind::CloseParen,
                '[' => TokenKind::OpenSquare,
                ']' => TokenKind::CloseSquare,
                '{' => TokenKind::OpenCurly,
                '}' => TokenKind::CloseCurly,
                ',' => TokenKind::Comma,
                ':' => TokenKind::Colon,
                ';' => TokenKind::Semicolon,
                c => TokenKind::Delim(c),
            }
        };
        Some(Token {
            kind,
            start,
            end: self.offset(),
            value,
        })
    }
}

fn is_whitespace(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{c}')
}

fn is_name_start(c: char) -> bool {
    c.is_ascii_alphabetic() || c == '_' || !c.is_ascii()
}

fn is_name(c: char) -> bool {
    is_name_start(c) || c.is_ascii_digit() || c == '-'
}

fn is_non_printable(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{8}' | '\u{b}' | '\u{e}'..='\u{1f}' | '\u{7f}')
}

fn valid_escape(a: Option<char>, b: Option<char>) -> bool {
    a == Some('\\') && !matches!(b, Some('\n' | '\r' | '\u{c}') | None)
}

fn starts_ident(a: Option<char>, b: Option<char>, c: Option<char>) -> bool {
    match a {
        Some('-') => b.is_some_and(is_name_start) || b == Some('-') || valid_escape(b, c),
        Some('\\') => valid_escape(a, b),
        Some(a) => is_name_start(a),
        None => false,
    }
}

/// The tokens of a text, comments and whitespace included, in order.
pub fn tokenize(text: &str) -> Vec<Token> {
    let mut reader = Reader { text, at: 0 };
    let mut tokens = Vec::new();
    while let Some(token) = reader.token() {
        tokens.push(token);
    }
    tokens
}

/// A text with its comments taken out (a comment between two name characters leaves a space),
/// and the text of a comment never closed, which runs to the end as in a browser.
pub fn without_comments(text: &str) -> (String, Option<String>) {
    let mut out = String::with_capacity(text.len());
    let mut unclosed = None;
    let tokens = tokenize(text);
    for (i, token) in tokens.iter().enumerate() {
        match token.kind {
            TokenKind::Comment { closed } => {
                if !closed {
                    let rest = text[token.start..].trim();
                    unclosed = (!rest.is_empty()).then(|| rest.to_owned());
                    break;
                }
                let before = out.chars().last();
                let after = tokens
                    .get(i + 1)
                    .and_then(|t| text[t.start..].chars().next());
                if before.is_some_and(is_name) && after.is_some_and(is_name) {
                    out.push(' ');
                }
            }
            _ => out.push_str(&text[token.start..token.end]),
        }
    }
    (out, unclosed)
}

/// At-rules whose blocks hold rules (CANVAS-COMP-014).
pub const GROUP_AT_RULES: [&str; 4] = ["media", "supports", "container", "layer"];

/// One rule of a stylesheet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Rule {
    /// `selector { body }`.
    Style { selector: String, body: String },
    /// `@name prelude;` or `@name prelude { … }`.
    At(AtRule),
}

/// An at-rule: its name in lower case (any vendor prefix kept), its prelude as written (`@`
/// and name included), and its block.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AtRule {
    pub name: String,
    pub prelude: String,
    pub block: Option<AtBlock>,
}

/// An at-rule's block: rules for a group at-rule, else its text as written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AtBlock {
    Rules(Vec<Rule>),
    Text(String),
}

impl AtRule {
    /// The at-rule as text; `inner` stands for a group's rules.
    pub fn text(&self, inner: &str) -> String {
        match &self.block {
            None => format!("{};", self.prelude),
            Some(AtBlock::Text(body)) => format!("{} {{{body}}}", self.prelude),
            Some(AtBlock::Rules(_)) => format!("{} {{\n{inner}\n}}", self.prelude),
        }
    }
}

/// A stylesheet as read: its rules, and where reading first went wrong.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sheet {
    pub rules: Vec<Rule>,
    /// From the first place reading went wrong (text outside any rule, a block or string never
    /// closed, a comment never closed) to the end of what was being read there, trimmed.
    pub unread: Option<String>,
}

/// The longest excerpt of unread CSS an issue quotes.
pub const UNREAD_EXCERPT: usize = 120;

impl Sheet {
    /// [`Sheet::unread`] cut to [`UNREAD_EXCERPT`] characters with `…`.
    pub fn unread_excerpt(&self) -> Option<String> {
        let unread = self.unread.as_ref()?;
        Some(if unread.chars().count() > UNREAD_EXCERPT {
            let cut: String = unread.chars().take(UNREAD_EXCERPT).collect();
            format!("{cut}…")
        } else {
            unread.clone()
        })
    }
}

/// The position of the `}` matching the `{` at token `open`, or `None` when it never closes.
/// `()`, `[]` and `{}` nest.
fn block_end(tokens: &[Token], open: usize) -> Option<usize> {
    let mut stack: Vec<TokenKind> = Vec::new();
    for (i, token) in tokens.iter().enumerate().skip(open) {
        match token.kind {
            TokenKind::OpenCurly => stack.push(TokenKind::CloseCurly),
            TokenKind::OpenSquare => stack.push(TokenKind::CloseSquare),
            TokenKind::OpenParen | TokenKind::Function => stack.push(TokenKind::CloseParen),
            kind @ (TokenKind::CloseCurly | TokenKind::CloseSquare | TokenKind::CloseParen) => {
                // A closer that does not match the open block closes nothing.
                if stack.last() == Some(&kind) {
                    stack.pop();
                    if stack.is_empty() {
                        return Some(i);
                    }
                } else if kind == TokenKind::CloseCurly
                    && let Some(at) = stack.iter().rposition(|k| *k == TokenKind::CloseCurly)
                {
                    stack.truncate(at);
                    if stack.is_empty() {
                        return Some(i);
                    }
                }
            }
            _ => {}
        }
    }
    None
}

/// For every `{` token, the position of its matching `}` as [`block_end`] finds it, in one
/// pass: a `{` scanned on its own sees the same tokens above it as the whole scan does, so
/// nested blocks cost linear work, not a scan per block.
fn block_ends(tokens: &[Token]) -> Vec<Option<usize>> {
    let mut ends = vec![None; tokens.len()];
    // (the closer each open token wants, its index)
    let mut stack: Vec<(TokenKind, usize)> = Vec::new();
    for (i, token) in tokens.iter().enumerate() {
        match token.kind {
            TokenKind::OpenCurly => stack.push((TokenKind::CloseCurly, i)),
            TokenKind::OpenSquare => stack.push((TokenKind::CloseSquare, i)),
            TokenKind::OpenParen | TokenKind::Function => stack.push((TokenKind::CloseParen, i)),
            kind @ (TokenKind::CloseCurly | TokenKind::CloseSquare | TokenKind::CloseParen) => {
                if stack.last().is_some_and(|(k, _)| *k == kind) {
                    if let Some((_, open)) = stack.pop()
                        && kind == TokenKind::CloseCurly
                    {
                        ends[open] = Some(i);
                    }
                } else if kind == TokenKind::CloseCurly
                    && let Some(at) = stack.iter().rposition(|(k, _)| *k == TokenKind::CloseCurly)
                {
                    ends[stack[at].1] = Some(i);
                    stack.truncate(at);
                }
            }
            _ => {}
        }
    }
    ends
}

/// Where a prelude starting at token `from` ends: the index of its `{` or `;`, or of a `}` /
/// the end that cut it. `()` and `[]` nest.
fn prelude_end(tokens: &[Token], from: usize) -> usize {
    let mut depth = 0usize;
    for (i, token) in tokens.iter().enumerate().skip(from) {
        match token.kind {
            TokenKind::OpenParen | TokenKind::Function | TokenKind::OpenSquare => depth += 1,
            TokenKind::CloseParen | TokenKind::CloseSquare => depth = depth.saturating_sub(1),
            TokenKind::OpenCurly | TokenKind::CloseCurly | TokenKind::Semicolon if depth == 0 => {
                return i;
            }
            TokenKind::OpenCurly | TokenKind::CloseCurly => return i,
            _ => {}
        }
    }
    tokens.len()
}

fn is_bad(kind: TokenKind) -> bool {
    matches!(
        kind,
        TokenKind::BadString | TokenKind::BadUrl | TokenKind::String { closed: false }
    )
}

/// How deep group at-rules nest before the reader stops reading them.
pub const MAX_GROUP_DEPTH: usize = 256;

/// One group being read: its rules so far, the at-rule it is the block of, and the index of
/// the token that closes it.
struct Frame {
    rules: Vec<Rule>,
    group: Option<(String, String)>,
    close: usize,
}

/// Reads a stylesheet (CSS Syntax 3, "consume a list of rules"), comments taken out first.
#[allow(clippy::too_many_lines)] // one branch per kind of rule
pub fn parse_stylesheet(source: &str) -> Sheet {
    let (css, unclosed_comment) = without_comments(source);
    let tokens = tokenize(&css);
    let ends = block_ends(&tokens);
    let text = |from: usize, to: usize| -> &str {
        let start = tokens.get(from).map_or(css.len(), |t| t.start);
        let end = if to == 0 {
            start
        } else {
            tokens.get(to - 1).map_or(css.len(), |t| t.end)
        };
        if end < start { "" } else { &css[start..end] }
    };
    // (where reading went wrong, the end of what was being read there)
    let mut failure: Option<(usize, usize)> = None;
    let mut fail = |at: usize, until: usize| {
        if failure.is_none_or(|(f, _)| at < f) {
            failure = Some((at, until));
        }
    };
    let mut stack = vec![Frame {
        rules: Vec::new(),
        group: None,
        close: tokens.len(),
    }];
    let mut i = 0;
    loop {
        let close = stack.last().map_or(tokens.len(), |f| f.close);
        if i >= close {
            let Some(frame) = stack.pop() else { break };
            let Some((name, prelude)) = frame.group else {
                stack.push(frame);
                break;
            };
            let rule = Rule::At(AtRule {
                name,
                prelude,
                block: Some(AtBlock::Rules(frame.rules)),
            });
            if let Some(parent) = stack.last_mut() {
                parent.rules.push(rule);
            }
            i = close + 1;
            continue;
        }
        let token = &tokens[i];
        match token.kind {
            TokenKind::Whitespace | TokenKind::Semicolon | TokenKind::Cdo | TokenKind::Cdc => {
                i += 1;
            }
            TokenKind::CloseCurly => {
                // A `}` closing nothing: lost to the end of the group it is in.
                fail(
                    token.start,
                    tokens.get(close).map_or(css.len(), |t| t.start),
                );
                i += 1;
            }
            TokenKind::AtKeyword => {
                let name = token.value.to_ascii_lowercase();
                let end = prelude_end(&tokens, i + 1);
                let prelude = text(i, end).trim_end().to_owned();
                let stop = tokens.get(end).map(|t| t.kind);
                for t in &tokens[i..end.min(tokens.len())] {
                    if is_bad(t.kind) {
                        fail(token.start, css.len());
                    }
                }
                match stop {
                    Some(TokenKind::OpenCurly) => {
                        let bare = name
                            .strip_prefix('-')
                            .and_then(|n| n.split_once('-').map(|(_, rest)| rest))
                            .unwrap_or(&name);
                        let inner_end = ends[end];
                        if inner_end.is_none() {
                            fail(token.start, css.len());
                        }
                        let inner_end = inner_end.unwrap_or(tokens.len()).min(close);
                        if GROUP_AT_RULES.contains(&bare) && stack.len() > MAX_GROUP_DEPTH {
                            // spec: groups nested deeper than this are not read (the reader
                            // and everything that walks its rules stay shallow); the block is
                            // reported as not read.
                            fail(
                                token.start,
                                tokens.get(inner_end).map_or(css.len(), |t| t.end),
                            );
                            i = inner_end + 1;
                        } else if GROUP_AT_RULES.contains(&bare) {
                            stack.push(Frame {
                                rules: Vec::new(),
                                group: Some((name, prelude)),
                                close: inner_end,
                            });
                            i = end + 1;
                        } else {
                            let body = text(end + 1, inner_end).to_owned();
                            if let Some(frame) = stack.last_mut() {
                                frame.rules.push(Rule::At(AtRule {
                                    name,
                                    prelude,
                                    block: Some(AtBlock::Text(body)),
                                }));
                            }
                            i = inner_end + 1;
                        }
                    }
                    Some(TokenKind::Semicolon | TokenKind::CloseCurly) | None => {
                        if let Some(frame) = stack.last_mut() {
                            frame.rules.push(Rule::At(AtRule {
                                name,
                                prelude,
                                block: None,
                            }));
                        }
                        i = if stop == Some(TokenKind::Semicolon) {
                            end + 1
                        } else {
                            end
                        };
                    }
                    Some(_) => i = end,
                }
            }
            _ => {
                let end = prelude_end(&tokens, i);
                let start = token.start;
                let selector = text(i, end).trim().to_owned();
                let semicolon = tokens.get(end).map(|t| t.kind) == Some(TokenKind::Semicolon);
                let curly = tokens.get(end).map(|t| t.kind) == Some(TokenKind::OpenCurly);
                if !curly || end >= close {
                    // Text outside any rule: a declaration with no rule, a word, the end.
                    let until = tokens.get(close).map_or(css.len(), |t| t.start);
                    fail(start, until);
                    i = if semicolon { end + 1 } else { end.max(i + 1) };
                    continue;
                }
                let inner_end = ends[end];
                if inner_end.is_none() {
                    fail(start, css.len());
                }
                let inner_end = inner_end.unwrap_or(tokens.len()).min(close);
                for t in &tokens[i..inner_end] {
                    if is_bad(t.kind) {
                        fail(start, css.len());
                    }
                }
                let body = text(end + 1, inner_end).to_owned();
                if !selector.is_empty()
                    && let Some(frame) = stack.last_mut()
                {
                    frame.rules.push(Rule::Style { selector, body });
                }
                i = inner_end + 1;
            }
        }
    }
    let rules = stack.pop().map(|f| f.rules).unwrap_or_default();
    let lost = failure.map(|(at, until)| css[at..until.max(at).min(css.len())].trim().to_owned());
    let unread = [lost, unclosed_comment]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    Sheet {
        rules,
        unread: (!unread.is_empty()).then_some(unread),
    }
}

/// A declaration: its property name and its value as written (`!important` included).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Declaration {
    pub name: String,
    pub value: String,
}

/// The declarations of a block, in order. One that does not read (`color red`) is passed over,
/// as in a browser; nested rules are not declarations.
pub fn declarations(body: &str) -> Vec<Declaration> {
    let tokens = tokenize(body);
    let mut out = Vec::new();
    let mut from = 0;
    while from < tokens.len() {
        let end = prelude_end(&tokens, from);
        let piece = &tokens[from..end.min(tokens.len())];
        let stop = tokens.get(end).map(|t| t.kind);
        let name = piece.iter().find(|t| t.kind != TokenKind::Whitespace);
        let colon = piece.iter().position(|t| t.kind == TokenKind::Colon);
        if stop != Some(TokenKind::OpenCurly)
            && let (Some(name), Some(colon)) = (name, colon)
            && name.kind == TokenKind::Ident
            && piece[..colon]
                .iter()
                .all(|t| t.kind == TokenKind::Whitespace || std::ptr::eq(t, name))
        {
            let value_start = piece[colon].end;
            let value_end = piece.last().map_or(value_start, |t| t.end);
            out.push(Declaration {
                name: name.value.clone(),
                value: body[value_start..value_end.max(value_start)]
                    .trim()
                    .to_owned(),
            });
        }
        from = match stop {
            Some(TokenKind::OpenCurly) => block_end(&tokens, end).map_or(tokens.len(), |e| e + 1),
            _ => end + 1,
        };
    }
    out
}

/// A selector list's selectors as written, trimmed, split at its top-level commas.
pub fn selector_list(list: &str) -> Vec<String> {
    let tokens = tokenize(list);
    let mut out = Vec::new();
    let mut depth = 0usize;
    let mut start = 0;
    for token in &tokens {
        match token.kind {
            TokenKind::OpenParen | TokenKind::Function | TokenKind::OpenSquare => depth += 1,
            TokenKind::CloseParen | TokenKind::CloseSquare => depth = depth.saturating_sub(1),
            TokenKind::Comma if depth == 0 => {
                out.push(list[start..token.start].trim().to_owned());
                start = token.end;
            }
            _ => {}
        }
    }
    out.push(list[start..].trim().to_owned());
    out.retain(|s| !s.is_empty());
    out
}

/// What a compound asks of an element, as far as can be told without a layout engine.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Wanted {
    /// The type selector, lower case (`None` for none or `*`).
    pub tag: Option<String>,
    pub classes: BTreeSet<String>,
    pub ids: BTreeSet<String>,
    /// Attribute selectors: name (lower case), and an operator and value when it has them.
    pub attrs: Vec<AttrSelector>,
    /// Does it have pseudo-classes (which are not checked)?
    pub pseudo: bool,
}

/// `[name]` or `[name op "value" i]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttrSelector {
    pub name: String,
    /// `=`, `~=`, `|=`, `^=`, `$=` or `*=`.
    pub op: Option<String>,
    pub value: String,
    pub ignore_case: bool,
}

impl AttrSelector {
    /// Does an attribute value meet it?
    pub fn holds(&self, value: Option<&str>) -> bool {
        let Some(value) = value else { return false };
        let Some(op) = &self.op else { return true };
        let (have, want) = if self.ignore_case {
            (value.to_lowercase(), self.value.to_lowercase())
        } else {
            (value.to_owned(), self.value.clone())
        };
        match op.as_str() {
            "=" => have == want,
            "~=" => have.split_ascii_whitespace().any(|w| w == want),
            "|=" => have == want || have.starts_with(&format!("{want}-")),
            "^=" => !want.is_empty() && have.starts_with(&want),
            "$=" => !want.is_empty() && have.ends_with(&want),
            "*=" => !want.is_empty() && have.contains(&want),
            _ => false,
        }
    }
}

impl Wanted {
    /// Does an element with this tag and these attributes meet it? Pseudo-classes are taken as
    /// holding.
    pub fn matches(&self, tag: &str, attrs: &[(String, String)]) -> bool {
        let get = |name: &str| {
            attrs
                .iter()
                .find(|(n, _)| n.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.as_str())
        };
        if self
            .tag
            .as_ref()
            .is_some_and(|t| !t.eq_ignore_ascii_case(tag))
        {
            return false;
        }
        let classes: BTreeSet<&str> = get("class")
            .unwrap_or_default()
            .split_ascii_whitespace()
            .collect();
        if !self.classes.iter().all(|c| classes.contains(c.as_str())) {
            return false;
        }
        if !self.ids.iter().all(|id| get("id") == Some(id.as_str())) {
            return false;
        }
        self.attrs.iter().all(|a| a.holds(get(&a.name)))
    }
}

/// One compound of a complex selector: its text, the combinator before it (`""` for the first,
/// `" "`, `">"`, `"+"` or `"~"`), and what it asks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Compound {
    pub text: String,
    pub combinator: String,
    pub wanted: Wanted,
}

/// A complex selector cut at its combinators (`.a > .b c` → `.a`, `.b`, `c`). Empty for a
/// selector with nothing in it.
pub fn compounds(selector: &str) -> Vec<Compound> {
    let tokens = tokenize(selector);
    let mut out: Vec<Compound> = Vec::new();
    let mut depth = 0usize;
    let mut combinator = String::new();
    let mut pending: Option<String> = None;
    let mut start: Option<usize> = None;
    let mut end = 0;
    let mut wanted = Wanted::default();
    let mut after_colon = false;
    let mut i = 0;
    let flush = |out: &mut Vec<Compound>,
                 start: &mut Option<usize>,
                 end: usize,
                 combinator: &mut String,
                 wanted: &mut Wanted| {
        if let Some(s) = start.take() {
            out.push(Compound {
                text: selector[s..end].trim().to_owned(),
                combinator: std::mem::take(combinator),
                wanted: std::mem::take(wanted),
            });
        }
    };
    while i < tokens.len() {
        let token = &tokens[i];
        if depth > 0 {
            match token.kind {
                TokenKind::OpenParen | TokenKind::Function | TokenKind::OpenSquare => depth += 1,
                TokenKind::CloseParen | TokenKind::CloseSquare => depth -= 1,
                _ => {}
            }
            end = token.end;
            i += 1;
            continue;
        }
        let combinator_here = match token.kind {
            TokenKind::Whitespace => {
                if start.is_some() && pending.is_none() {
                    pending = Some(" ".into());
                }
                i += 1;
                continue;
            }
            TokenKind::Delim(c @ ('>' | '+' | '~')) => Some(c.to_string()),
            _ => None,
        };
        if let Some(c) = combinator_here {
            pending = Some(c);
            i += 1;
            continue;
        }
        if let Some(c) = pending.take() {
            flush(&mut out, &mut start, end, &mut combinator, &mut wanted);
            combinator = c;
        }
        if start.is_none() {
            start = Some(token.start);
        }
        end = token.end;
        match token.kind {
            TokenKind::Ident if after_colon => after_colon = false,
            TokenKind::Ident => wanted.tag = Some(token.value.to_ascii_lowercase()),
            TokenKind::Delim('.') => {
                if let Some(next) = tokens.get(i + 1)
                    && next.kind == TokenKind::Ident
                {
                    wanted.classes.insert(next.value.clone());
                    end = next.end;
                    i += 1;
                }
            }
            TokenKind::Hash { .. } => {
                wanted.ids.insert(token.value.clone());
            }
            TokenKind::Colon => {
                after_colon = true;
                wanted.pseudo = true;
            }
            TokenKind::Function => {
                after_colon = false;
                depth = 1;
            }
            TokenKind::OpenSquare => {
                let close = tokens[i..]
                    .iter()
                    .position(|t| t.kind == TokenKind::CloseSquare)
                    .map_or(tokens.len(), |p| i + p);
                if let Some(attr) = attribute(&tokens[i + 1..close]) {
                    wanted.attrs.push(attr);
                }
                end = tokens.get(close).map_or(selector.len(), |t| t.end);
                i = close;
            }
            _ => {}
        }
        i += 1;
    }
    flush(&mut out, &mut start, end, &mut combinator, &mut wanted);
    out
}

fn attribute(tokens: &[Token]) -> Option<AttrSelector> {
    let mut parts = tokens.iter().filter(|t| t.kind != TokenKind::Whitespace);
    let mut name = parts.next()?;
    // `[ns|name]`: the name after the bar.
    let mut rest: Vec<&Token> = parts.collect();
    if rest
        .first()
        .is_some_and(|t| t.kind == TokenKind::Delim('|'))
        && rest.get(1).is_some_and(|t| t.kind == TokenKind::Ident)
    {
        name = rest[1];
        rest.drain(..2);
    }
    if name.kind != TokenKind::Ident {
        return None;
    }
    let mut op = String::new();
    let mut at = 0;
    while let Some(t) = rest.get(at) {
        match t.kind {
            TokenKind::Delim(c @ ('~' | '|' | '^' | '$' | '*')) if op.is_empty() => op.push(c),
            TokenKind::Delim('=') => {
                op.push('=');
                at += 1;
                break;
            }
            _ => break,
        }
        at += 1;
    }
    if !op.ends_with('=') {
        return Some(AttrSelector {
            name: name.value.to_ascii_lowercase(),
            op: None,
            value: String::new(),
            ignore_case: false,
        });
    }
    let value = rest.get(at).map(|t| t.value.clone()).unwrap_or_default();
    let ignore_case = rest
        .get(at + 1)
        .is_some_and(|t| t.kind == TokenKind::Ident && t.value.eq_ignore_ascii_case("i"));
    Some(AttrSelector {
        name: name.value.to_ascii_lowercase(),
        op: Some(op),
        value,
        ignore_case,
    })
}

/// A selector split before its trailing pseudo-element (`::before`, `::part(x)`, or the legacy
/// `:before`, `:after`, `:first-line`, `:first-letter`), which must stay last.
pub fn split_pseudo_element(selector: &str) -> (&str, &str) {
    let tokens = tokenize(selector);
    let mut depth = 0usize;
    let mut found: Option<usize> = None;
    for (i, token) in tokens.iter().enumerate() {
        match token.kind {
            TokenKind::OpenParen | TokenKind::Function | TokenKind::OpenSquare => {
                depth += 1;
                continue;
            }
            TokenKind::CloseParen | TokenKind::CloseSquare => {
                depth = depth.saturating_sub(1);
                continue;
            }
            TokenKind::Whitespace | TokenKind::Delim('>' | '+' | '~') if depth == 0 => {
                found = None;
                continue;
            }
            _ => {}
        }
        if depth > 0 || token.kind != TokenKind::Colon || found.is_some() {
            continue;
        }
        let next = tokens.get(i + 1);
        let double = next.is_some_and(|t| t.kind == TokenKind::Colon);
        let legacy = next.is_some_and(|t| {
            t.kind == TokenKind::Ident
                && ["before", "after", "first-line", "first-letter"]
                    .iter()
                    .any(|n| t.value.eq_ignore_ascii_case(n))
        });
        if double || legacy {
            found = Some(token.start);
        }
    }
    match found {
        Some(at) => (selector[..at].trim_end(), &selector[at..]),
        None => (selector.trim_end(), ""),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_comp_014_block_ends_in_one_pass_agree_with_each_block() {
        for css in [
            "a{b{c}d}e{",
            "@media x{a{(}]}b{[}}",
            "a{f(b{c}]d}e}",
            "}{{}}{(}{[}}}",
            "a{b:url(x}y)}",
        ] {
            let tokens = tokenize(css);
            let ends = block_ends(&tokens);
            for (i, t) in tokens.iter().enumerate() {
                if t.kind == TokenKind::OpenCurly {
                    assert_eq!(ends[i], block_end(&tokens, i), "{css} at {i}");
                }
            }
        }
    }

    /// 3 MB of nested at-rules read in linear time (each block's end found once).
    #[test]
    fn canvas_comp_014_nested_at_rules_read_in_linear_time() {
        let open = "@media screen{";
        let count = 3_000_000 / open.len();
        let mut css = open.repeat(count);
        let sheet = parse_stylesheet(&css);
        assert_eq!(sheet.rules.len(), 1);
        assert!(sheet.unread.is_some(), "never closed");
        css.push_str("a{color:red}");
        css.push_str(&"}".repeat(count));
        let sheet = parse_stylesheet(&css);
        let mut depth = 0;
        let mut rule = &sheet.rules[0];
        while let Rule::At(AtRule {
            block: Some(AtBlock::Rules(rules)),
            ..
        }) = rule
        {
            depth += 1;
            let Some(first) = rules.first() else { break };
            rule = first;
        }
        assert_eq!(depth, MAX_GROUP_DEPTH, "deeper groups are not read");
        assert!(sheet.unread.is_some());
        // Within the limit, everything reads.
        let nested = format!(
            "{}a{{color:red}}{}",
            open.repeat(MAX_GROUP_DEPTH),
            "}".repeat(MAX_GROUP_DEPTH)
        );
        let sheet = parse_stylesheet(&nested);
        assert!(sheet.unread.is_none(), "{:?}", sheet.unread_excerpt());
    }
}
