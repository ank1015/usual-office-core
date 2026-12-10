//! The tokenizer of the WHATWG HTML standard (§13.2.5), every state, over Unicode text.
//!
//! It reads the source as bytes, since every character the states test is ASCII: any byte from
//! 0x80 up is "anything else" in every state, so a multi-byte character is copied whole. CR LF and
//! lone CR are read as LF (input preprocessing), while every span points into the original bytes.
//! The tree builder pulls one token at a time and sets the state for raw-text elements, as the
//! standard has it. Nothing here recurses.

use std::collections::{BTreeSet, VecDeque};
use std::ops::Range;

use usual_base::hash::SmallVec;

use super::entities;

/// A compact 32-bit byte range of the source (frames are capped at 3 MB).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Span {
    pub start: u32,
    pub end: u32,
}

impl Span {
    /// Sentinel representing an absent span (`Option<Span>` without extra discriminant bytes).
    pub const NONE: Self = Self {
        start: u32::MAX,
        end: u32::MAX,
    };

    #[inline]
    pub const fn new(start: usize, end: usize) -> Self {
        Self {
            start: start as u32,
            end: end as u32,
        }
    }

    #[inline]
    pub const fn start_usize(self) -> usize {
        self.start as usize
    }

    #[inline]
    pub const fn end_usize(self) -> usize {
        self.end as usize
    }

    #[inline]
    pub const fn range(self) -> Range<usize> {
        self.start as usize..self.end as usize
    }

    #[inline]
    pub const fn is_none(self) -> bool {
        self.start == u32::MAX
    }

    #[inline]
    pub const fn into_option(self) -> Option<Self> {
        if self.is_none() { None } else { Some(self) }
    }
}

/// What kind of characters a character token holds. A token holds one kind only, so the tree
/// builder can treat whitespace and the rest as the standard does without splitting text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CharClass {
    /// Tab, LF, FF, CR and space.
    Space,
    /// U+0000.
    Null,
    Other,
}

/// One attribute of a tag, as written.
#[derive(Debug, Clone)]
pub(crate) struct TokAttr {
    pub name: String,
    pub value: String,
    pub name_span: Span,
    /// The value's bytes between its quotes (or the unquoted value). `None` without a value.
    pub value_span: Option<Span>,
    /// From the name's start to the value's end, its closing quote included.
    pub span: Span,
    /// `b'"'`, `b'\''`, or 0 for an unquoted or absent value.
    pub quote: u8,
}

#[derive(Debug, Clone)]
pub(crate) struct Tag {
    pub name: String,
    pub attrs: SmallVec<[TokAttr; 2]>,
    pub self_closing: bool,
    /// From `<` to `>` included.
    pub span: Span,
    /// Where a new attribute is written: right after the last attribute written in the tag
    /// (a dropped duplicate included), or after the name.
    pub attrs_end: u32,
}

#[derive(Debug, Clone)]
pub(crate) struct Doctype {
    pub name: Option<String>,
    pub public_id: Option<String>,
    pub system_id: Option<String>,
    pub force_quirks: bool,
    pub span: Span,
}

#[derive(Debug, Clone)]
pub(crate) enum Token {
    Doctype(Doctype),
    StartTag(Tag),
    EndTag(Tag),
    Comment {
        text: String,
        span: Span,
    },
    Chars {
        text: String,
        span: Span,
        class: CharClass,
    },
    Eof {
        at: usize,
    },
}

/// The tokenizer states (§13.2.5.1 to §13.2.5.80). Character reference states are a subroutine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum State {
    Data,
    Rcdata,
    Rawtext,
    ScriptData,
    Plaintext,
    TagOpen,
    EndTagOpen,
    TagName,
    RcdataLessThan,
    RcdataEndTagOpen,
    RcdataEndTagName,
    RawtextLessThan,
    RawtextEndTagOpen,
    RawtextEndTagName,
    ScriptDataLessThan,
    ScriptDataEndTagOpen,
    ScriptDataEndTagName,
    ScriptDataEscapeStart,
    ScriptDataEscapeStartDash,
    ScriptDataEscaped,
    ScriptDataEscapedDash,
    ScriptDataEscapedDashDash,
    ScriptDataEscapedLessThan,
    ScriptDataEscapedEndTagOpen,
    ScriptDataEscapedEndTagName,
    ScriptDataDoubleEscapeStart,
    ScriptDataDoubleEscaped,
    ScriptDataDoubleEscapedDash,
    ScriptDataDoubleEscapedDashDash,
    ScriptDataDoubleEscapedLessThan,
    ScriptDataDoubleEscapeEnd,
    BeforeAttrName,
    AttrName,
    AfterAttrName,
    BeforeAttrValue,
    AttrValueDouble,
    AttrValueSingle,
    AttrValueUnquoted,
    AfterAttrValueQuoted,
    SelfClosingStartTag,
    BogusComment,
    MarkupDeclarationOpen,
    CommentStart,
    CommentStartDash,
    Comment,
    CommentLessThan,
    CommentLessThanBang,
    CommentLessThanBangDash,
    CommentLessThanBangDashDash,
    CommentEndDash,
    CommentEnd,
    CommentEndBang,
    Doctype,
    BeforeDoctypeName,
    DoctypeName,
    AfterDoctypeName,
    AfterDoctypePublicKeyword,
    BeforeDoctypePublicId,
    DoctypePublicIdDouble,
    DoctypePublicIdSingle,
    AfterDoctypePublicId,
    BetweenDoctypePublicAndSystem,
    AfterDoctypeSystemKeyword,
    BeforeDoctypeSystemId,
    DoctypeSystemIdDouble,
    DoctypeSystemIdSingle,
    AfterDoctypeSystemId,
    BogusDoctype,
    CdataSection,
    CdataSectionBracket,
    CdataSectionEnd,
}

/// The tag being built.
#[derive(Debug, Default)]
struct TagBuf {
    end: bool,
    name: Vec<u8>,
    attrs: SmallVec<[TokAttr; 2]>,
    /// The attributes' names once there are many, so a duplicate is found in one look.
    names: BTreeSet<String>,
    self_closing: bool,
    start: usize,
    attrs_end: usize,
    // the attribute being built
    attr_name: Vec<u8>,
    attr_value: Vec<u8>,
    attr_name_start: usize,
    attr_name_end: usize,
    attr_value_start: usize,
    attr_value_end: Option<usize>,
    attr_quote: u8,
    attr_open: bool,
}

#[derive(Debug)]
pub(crate) struct Tokenizer<'a> {
    input: &'a [u8],
    pos: usize,
    /// Where the last character read started, for reconsuming.
    prev: usize,
    pub state: State,
    queue: VecDeque<Token>,
    tag: TagBuf,
    /// The name of the last start tag emitted, for "appropriate end tag token".
    last_start: Vec<u8>,
    /// The temporary buffer.
    temp: Vec<u8>,
    comment: Vec<u8>,
    comment_start: usize,
    doctype: DoctypeBuf,
    /// Pending characters, all of one class.
    chars: Vec<u8>,
    chars_start: usize,
    chars_end: usize,
    chars_class: CharClass,
    /// Set by the tree builder: the adjusted current node is not in the HTML namespace, so a
    /// CDATA section is one.
    pub allow_cdata: bool,
    done: bool,
}

#[derive(Debug, Default)]
struct DoctypeBuf {
    name: Option<Vec<u8>>,
    public_id: Option<Vec<u8>>,
    system_id: Option<Vec<u8>>,
    force_quirks: bool,
    start: usize,
}

const REPLACEMENT: &[u8] = "\u{FFFD}".as_bytes();

fn class_of(c: u8) -> CharClass {
    match c {
        b'\t' | b'\n' | 0x0C | b'\r' | b' ' => CharClass::Space,
        0 => CharClass::Null,
        _ => CharClass::Other,
    }
}

fn lower(c: u8) -> u8 {
    c.to_ascii_lowercase()
}

fn into_string(bytes: Vec<u8>) -> String {
    // Every byte sequence is copied from valid UTF-8 whole, or is ASCII or U+FFFD.
    String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

/// The 0x80–0x9F replacements of numeric character references (§13.2.5.80).
fn c1_replacement(n: u32) -> Option<u32> {
    Some(match n {
        0x80 => 0x20AC,
        0x82 => 0x201A,
        0x83 => 0x0192,
        0x84 => 0x201E,
        0x85 => 0x2026,
        0x86 => 0x2020,
        0x87 => 0x2021,
        0x88 => 0x02C6,
        0x89 => 0x2030,
        0x8A => 0x0160,
        0x8B => 0x2039,
        0x8C => 0x0152,
        0x8E => 0x017D,
        0x91 => 0x2018,
        0x92 => 0x2019,
        0x93 => 0x201C,
        0x94 => 0x201D,
        0x95 => 0x2022,
        0x96 => 0x2013,
        0x97 => 0x2014,
        0x98 => 0x02DC,
        0x99 => 0x2122,
        0x9A => 0x0161,
        0x9B => 0x203A,
        0x9C => 0x0153,
        0x9E => 0x017E,
        0x9F => 0x0178,
        _ => return None,
    })
}

/// The value of a numeric character reference after the standard's replacements.
pub(crate) fn numeric_value(n: u32) -> char {
    if n == 0 || n > 0x0010_FFFF || (0xD800..=0xDFFF).contains(&n) {
        return '\u{FFFD}';
    }
    if let Some(r) = c1_replacement(n) {
        return char::from_u32(r).unwrap_or('\u{FFFD}');
    }
    char::from_u32(n).unwrap_or('\u{FFFD}')
}

/// A character reference read at `at` (just after the `&`): the decoded text and the number of
/// bytes it takes after the `&`, or `None` when the `&` is text.
pub(crate) fn char_ref(input: &[u8], at: usize, in_attr: bool) -> Option<(String, usize)> {
    let c = *input.get(at)?;
    if c == b'#' {
        let mut i = at + 1;
        let hex = matches!(input.get(i), Some(b'x' | b'X'));
        if hex {
            i += 1;
        }
        let digits_start = i;
        let mut value: u32 = 0;
        while let Some(&d) = input.get(i) {
            let digit = if hex {
                match d {
                    b'0'..=b'9' => u32::from(d - b'0'),
                    b'a'..=b'f' => u32::from(d - b'a' + 10),
                    b'A'..=b'F' => u32::from(d - b'A' + 10),
                    _ => break,
                }
            } else if d.is_ascii_digit() {
                u32::from(d - b'0')
            } else {
                break;
            };
            value = value
                .saturating_mul(if hex { 16 } else { 10 })
                .saturating_add(digit)
                .min(0x0011_0000);
            i += 1;
        }
        if i == digits_start {
            return None;
        }
        if input.get(i) == Some(&b';') {
            i += 1;
        }
        return Some((numeric_value(value).to_string(), i - at));
    }
    if !c.is_ascii_alphanumeric() {
        return None;
    }
    // The candidate: alphanumerics, then a semicolon, at most the longest name.
    let mut end = at;
    while end < input.len() && end - at < entities::LONGEST && input[end].is_ascii_alphanumeric() {
        end += 1;
    }
    if end < input.len() && end - at < entities::LONGEST && input[end] == b';' {
        end += 1;
    }
    let mut len = end - at;
    while len > 0 {
        let name = &input[at..at + len];
        if let Some((a, b)) = entities::lookup(name) {
            let last = name[len - 1];
            if in_attr
                && last != b';'
                && let Some(&next) = input.get(at + len)
                && (next == b'=' || next.is_ascii_alphanumeric())
            {
                return None;
            }
            let mut text = String::new();
            text.push(char::from_u32(a).unwrap_or('\u{FFFD}'));
            if b != 0 {
                text.push(char::from_u32(b).unwrap_or('\u{FFFD}'));
            }
            return Some((text, len));
        }
        len -= 1;
    }
    None
}

impl<'a> Tokenizer<'a> {
    pub fn new(input: &'a str) -> Self {
        Tokenizer {
            input: input.as_bytes(),
            pos: 0,
            prev: 0,
            state: State::Data,
            queue: VecDeque::new(),
            tag: TagBuf::default(),
            last_start: Vec::new(),
            temp: Vec::new(),
            comment: Vec::new(),
            comment_start: 0,
            doctype: DoctypeBuf::default(),
            chars: Vec::new(),
            chars_start: 0,
            chars_end: 0,
            chars_class: CharClass::Other,
            allow_cdata: false,
            done: false,
        }
    }

    /// Sets the "last start tag" (the html5lib tests' `lastStartTag`).
    #[cfg(test)]
    pub fn set_last_start(&mut self, name: &str) {
        self.last_start = name.as_bytes().to_vec();
    }

    /// The next character, CR LF and CR read as LF; `None` at the end.
    fn getc(&mut self) -> Option<u8> {
        self.prev = self.pos;
        let c = *self.input.get(self.pos)?;
        self.pos += 1;
        if c == b'\r' {
            if self.input.get(self.pos) == Some(&b'\n') {
                self.pos += 1;
            }
            return Some(b'\n');
        }
        Some(c)
    }

    fn reconsume(&mut self) {
        self.pos = self.prev;
    }

    fn starts_with_ci(&self, word: &[u8]) -> bool {
        self.input.len() >= self.pos + word.len()
            && self.input[self.pos..self.pos + word.len()].eq_ignore_ascii_case(word)
    }

    fn starts_with(&self, word: &[u8]) -> bool {
        self.input[self.pos..].starts_with(word)
    }

    // ----- emitting -----

    fn flush_chars(&mut self) {
        if !self.chars.is_empty() {
            let text = into_string(std::mem::take(&mut self.chars));
            self.queue.push_back(Token::Chars {
                text,
                span: Span::new(self.chars_start, self.chars_end),
                class: self.chars_class,
            });
        }
    }

    /// Emits bytes read from `start` to the current position as characters of `class`.
    fn emit_bytes(&mut self, bytes: &[u8], class: CharClass, start: usize) {
        if !self.chars.is_empty() && (self.chars_class != class || self.chars_end != start) {
            self.flush_chars();
        }
        if self.chars.is_empty() {
            self.chars_start = start;
            self.chars_class = class;
        }
        self.chars.extend_from_slice(bytes);
        self.chars_end = self.pos;
    }

    /// Emits the character just read (`c`, from `self.prev`).
    fn emit_char(&mut self, c: u8) {
        let start = self.prev;
        self.emit_bytes(&[c], class_of(c), start);
    }

    /// Emits the character just read, U+FFFD for NULL (RCDATA, RAWTEXT, script, PLAINTEXT).
    fn emit_char_or_replacement(&mut self, c: u8) {
        let start = self.prev;
        if c == 0 {
            self.emit_bytes(REPLACEMENT, CharClass::Other, start);
        } else {
            self.emit_bytes(&[c], class_of(c), start);
        }
    }

    /// Emits text that stands for the bytes from `start` to the current position.
    fn emit_str(&mut self, text: &str, start: usize) {
        // Split by class so every token holds one class.
        let mut from = 0;
        let bytes = text.as_bytes();
        while from < bytes.len() {
            let class = class_of(bytes[from]);
            let mut to = from + 1;
            while to < bytes.len() && class_of(bytes[to]) == class {
                to += 1;
            }
            self.emit_bytes(&bytes[from..to], class, start);
            from = to;
        }
    }

    fn emit(&mut self, token: Token) {
        self.flush_chars();
        self.queue.push_back(token);
    }

    fn emit_tag(&mut self) {
        self.finish_attr();
        let tag = std::mem::take(&mut self.tag);
        let name = into_string(tag.name);
        let built = Tag {
            name,
            attrs: tag.attrs,
            self_closing: tag.self_closing,
            span: Span::new(tag.start, self.pos),
            attrs_end: tag.attrs_end as u32,
        };
        if tag.end {
            self.emit(Token::EndTag(built));
        } else {
            self.last_start.clear();
            self.last_start.extend_from_slice(built.name.as_bytes());
            self.emit(Token::StartTag(built));
        }
    }

    fn emit_comment(&mut self) {
        let text = into_string(std::mem::take(&mut self.comment));
        let span = Span::new(self.comment_start, self.pos);
        self.emit(Token::Comment { text, span });
    }

    fn emit_doctype(&mut self) {
        let d = std::mem::take(&mut self.doctype);
        let span = Span::new(d.start, self.pos);
        self.emit(Token::Doctype(Doctype {
            name: d.name.map(into_string),
            public_id: d.public_id.map(into_string),
            system_id: d.system_id.map(into_string),
            force_quirks: d.force_quirks,
            span,
        }));
    }

    fn emit_eof(&mut self) {
        self.done = true;
        let at = self.input.len();
        self.emit(Token::Eof { at });
    }

    // ----- tags and attributes -----

    fn new_tag(&mut self, end: bool, start: usize) {
        self.tag = TagBuf {
            end,
            start,
            ..TagBuf::default()
        };
    }

    fn start_attr(&mut self) {
        self.finish_attr();
        self.tag.attr_open = true;
        self.tag.attr_name_start = self.prev;
        self.tag.attr_name_end = self.prev;
        self.tag.attr_value_end = None;
        self.tag.attr_quote = 0;
    }

    fn finish_attr(&mut self) {
        if !self.tag.attr_open {
            return;
        }
        self.tag.attr_open = false;
        let name = into_string(std::mem::take(&mut self.tag.attr_name));
        let value = into_string(std::mem::take(&mut self.tag.attr_value));
        let value_span = self
            .tag
            .attr_value_end
            .map(|end| Span::new(self.tag.attr_value_start, end));
        let end = match value_span {
            Some(span) => span.end_usize() + usize::from(self.tag.attr_quote != 0),
            None => self.tag.attr_name_end,
        };
        self.tag.attrs_end = end;
        // A duplicate attribute is dropped (a parse error); its bytes stay.
        if self.tag.end {
            return;
        }
        let duplicate = if self.tag.names.is_empty() {
            self.tag.attrs.iter().any(|a| a.name == name)
        } else {
            self.tag.names.contains(&name)
        };
        if duplicate {
            return;
        }
        if !self.tag.names.is_empty() {
            self.tag.names.insert(name.clone());
        } else if self.tag.attrs.len() >= 16 {
            self.tag.names = self.tag.attrs.iter().map(|a| a.name.clone()).collect();
            self.tag.names.insert(name.clone());
        }
        self.tag.attrs.push(TokAttr {
            name,
            value,
            name_span: Span::new(self.tag.attr_name_start, self.tag.attr_name_end),
            value_span,
            span: Span::new(self.tag.attr_name_start, end),
            quote: self.tag.attr_quote,
        });
    }

    fn is_appropriate_end_tag(&self) -> bool {
        !self.last_start.is_empty() && self.tag.name == self.last_start
    }

    /// Reads a character reference after `&` (just read). In an attribute value it is appended
    /// to the value; otherwise it is emitted.
    fn char_reference(&mut self, in_attr: bool) {
        let amp = self.prev;
        match char_ref(self.input, self.pos, in_attr) {
            Some((text, len)) => {
                self.pos += len;
                if in_attr {
                    self.tag.attr_value.extend_from_slice(text.as_bytes());
                } else {
                    self.emit_str(&text, amp);
                }
            }
            None => {
                if in_attr {
                    self.tag.attr_value.push(b'&');
                } else {
                    self.emit_bytes(b"&", CharClass::Other, amp);
                }
            }
        }
    }

    /// The next token. After `Eof` it returns `Eof` again.
    pub fn next_token(&mut self) -> Token {
        loop {
            if let Some(token) = self.queue.pop_front() {
                return token;
            }
            if self.done {
                return Token::Eof {
                    at: self.input.len(),
                };
            }
            self.step();
        }
    }

    /// Runs the state machine until at least one token is queued.
    #[allow(clippy::too_many_lines)]
    fn step(&mut self) {
        while self.queue.is_empty() && !self.done {
            match self.state {
                State::Data => self.data(),
                State::Rcdata => self.rcdata(),
                State::Rawtext => self.rawtext(),
                State::ScriptData => self.script_data(),
                State::Plaintext => match self.getc() {
                    Some(c) => self.emit_char_or_replacement(c),
                    None => self.emit_eof(),
                },
                State::TagOpen => self.tag_open(),
                State::EndTagOpen => self.end_tag_open(),
                State::TagName => self.tag_name(),
                State::RcdataLessThan => self.raw_less_than(State::Rcdata, State::RcdataEndTagOpen),
                State::RcdataEndTagOpen => {
                    self.raw_end_tag_open(State::Rcdata, State::RcdataEndTagName);
                }
                State::RcdataEndTagName => self.raw_end_tag_name(State::Rcdata),
                State::RawtextLessThan => {
                    self.raw_less_than(State::Rawtext, State::RawtextEndTagOpen);
                }
                State::RawtextEndTagOpen => {
                    self.raw_end_tag_open(State::Rawtext, State::RawtextEndTagName);
                }
                State::RawtextEndTagName => self.raw_end_tag_name(State::Rawtext),
                State::ScriptDataLessThan => self.script_less_than(),
                State::ScriptDataEndTagOpen => {
                    self.raw_end_tag_open(State::ScriptData, State::ScriptDataEndTagName);
                }
                State::ScriptDataEndTagName => self.raw_end_tag_name(State::ScriptData),
                State::ScriptDataEscapeStart => {
                    if let Some(b'-') = self.getc() {
                        self.state = State::ScriptDataEscapeStartDash;
                        self.emit_char(b'-');
                    } else {
                        self.reconsume();
                        self.state = State::ScriptData;
                    }
                }
                State::ScriptDataEscapeStartDash => {
                    if let Some(b'-') = self.getc() {
                        self.state = State::ScriptDataEscapedDashDash;
                        self.emit_char(b'-');
                    } else {
                        self.reconsume();
                        self.state = State::ScriptData;
                    }
                }
                State::ScriptDataEscaped => match self.getc() {
                    Some(b'-') => {
                        self.state = State::ScriptDataEscapedDash;
                        self.emit_char(b'-');
                    }
                    Some(b'<') => self.state = State::ScriptDataEscapedLessThan,
                    Some(c) => self.emit_char_or_replacement(c),
                    None => self.emit_eof(),
                },
                State::ScriptDataEscapedDash => match self.getc() {
                    Some(b'-') => {
                        self.state = State::ScriptDataEscapedDashDash;
                        self.emit_char(b'-');
                    }
                    Some(b'<') => self.state = State::ScriptDataEscapedLessThan,
                    Some(c) => {
                        self.state = State::ScriptDataEscaped;
                        self.emit_char_or_replacement(c);
                    }
                    None => self.emit_eof(),
                },
                State::ScriptDataEscapedDashDash => match self.getc() {
                    Some(b'-') => self.emit_char(b'-'),
                    Some(b'<') => self.state = State::ScriptDataEscapedLessThan,
                    Some(b'>') => {
                        self.state = State::ScriptData;
                        self.emit_char(b'>');
                    }
                    Some(c) => {
                        self.state = State::ScriptDataEscaped;
                        self.emit_char_or_replacement(c);
                    }
                    None => self.emit_eof(),
                },
                State::ScriptDataEscapedLessThan => {
                    let lt = self.prev;
                    match self.getc() {
                        Some(b'/') => {
                            self.temp.clear();
                            self.state = State::ScriptDataEscapedEndTagOpen;
                        }
                        Some(c) if c.is_ascii_alphabetic() => {
                            self.temp.clear();
                            self.emit_bytes(b"<", CharClass::Other, lt);
                            self.reconsume();
                            self.state = State::ScriptDataDoubleEscapeStart;
                        }
                        _ => {
                            self.reconsume();
                            self.emit_lt(lt);
                            self.state = State::ScriptDataEscaped;
                        }
                    }
                }
                State::ScriptDataEscapedEndTagOpen => {
                    self.raw_end_tag_open(
                        State::ScriptDataEscaped,
                        State::ScriptDataEscapedEndTagName,
                    );
                }
                State::ScriptDataEscapedEndTagName => {
                    self.raw_end_tag_name(State::ScriptDataEscaped);
                }
                State::ScriptDataDoubleEscapeStart => {
                    self.double_escape(State::ScriptDataDoubleEscaped, State::ScriptDataEscaped);
                }
                State::ScriptDataDoubleEscaped => match self.getc() {
                    Some(b'-') => {
                        self.state = State::ScriptDataDoubleEscapedDash;
                        self.emit_char(b'-');
                    }
                    Some(b'<') => {
                        self.state = State::ScriptDataDoubleEscapedLessThan;
                        self.emit_char(b'<');
                    }
                    Some(c) => self.emit_char_or_replacement(c),
                    None => self.emit_eof(),
                },
                State::ScriptDataDoubleEscapedDash => match self.getc() {
                    Some(b'-') => {
                        self.state = State::ScriptDataDoubleEscapedDashDash;
                        self.emit_char(b'-');
                    }
                    Some(b'<') => {
                        self.state = State::ScriptDataDoubleEscapedLessThan;
                        self.emit_char(b'<');
                    }
                    Some(c) => {
                        self.state = State::ScriptDataDoubleEscaped;
                        self.emit_char_or_replacement(c);
                    }
                    None => self.emit_eof(),
                },
                State::ScriptDataDoubleEscapedDashDash => match self.getc() {
                    Some(b'-') => self.emit_char(b'-'),
                    Some(b'<') => {
                        self.state = State::ScriptDataDoubleEscapedLessThan;
                        self.emit_char(b'<');
                    }
                    Some(b'>') => {
                        self.state = State::ScriptData;
                        self.emit_char(b'>');
                    }
                    Some(c) => {
                        self.state = State::ScriptDataDoubleEscaped;
                        self.emit_char_or_replacement(c);
                    }
                    None => self.emit_eof(),
                },
                State::ScriptDataDoubleEscapedLessThan => {
                    if let Some(b'/') = self.getc() {
                        self.temp.clear();
                        self.state = State::ScriptDataDoubleEscapeEnd;
                        self.emit_char(b'/');
                    } else {
                        self.reconsume();
                        self.state = State::ScriptDataDoubleEscaped;
                    }
                }
                State::ScriptDataDoubleEscapeEnd => {
                    self.double_escape(State::ScriptDataEscaped, State::ScriptDataDoubleEscaped);
                }
                State::BeforeAttrName => self.before_attr_name(),
                State::AttrName => self.attr_name(),
                State::AfterAttrName => self.after_attr_name(),
                State::BeforeAttrValue => self.before_attr_value(),
                State::AttrValueDouble => self.attr_value_quoted(b'"'),
                State::AttrValueSingle => self.attr_value_quoted(b'\''),
                State::AttrValueUnquoted => self.attr_value_unquoted(),
                State::AfterAttrValueQuoted => match self.getc() {
                    Some(b'\t' | b'\n' | 0x0C | b' ') => self.state = State::BeforeAttrName,
                    Some(b'/') => self.state = State::SelfClosingStartTag,
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_tag();
                    }
                    Some(_) => {
                        self.reconsume();
                        self.state = State::BeforeAttrName;
                    }
                    None => self.emit_eof(),
                },
                State::SelfClosingStartTag => match self.getc() {
                    Some(b'>') => {
                        self.tag.self_closing = true;
                        self.state = State::Data;
                        self.emit_tag();
                    }
                    Some(_) => {
                        self.reconsume();
                        self.state = State::BeforeAttrName;
                    }
                    None => self.emit_eof(),
                },
                State::BogusComment => self.bogus_comment(),
                State::MarkupDeclarationOpen => self.markup_declaration_open(),
                State::CommentStart => match self.getc() {
                    Some(b'-') => self.state = State::CommentStartDash,
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_comment();
                    }
                    _ => {
                        self.reconsume();
                        self.state = State::Comment;
                    }
                },
                State::CommentStartDash => match self.getc() {
                    Some(b'-') => self.state = State::CommentEnd,
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_comment();
                    }
                    Some(_) => {
                        self.comment.push(b'-');
                        self.reconsume();
                        self.state = State::Comment;
                    }
                    None => {
                        self.emit_comment();
                        self.emit_eof();
                    }
                },
                State::Comment => self.comment_state(),
                State::CommentLessThan => match self.getc() {
                    Some(b'!') => {
                        self.comment.push(b'!');
                        self.state = State::CommentLessThanBang;
                    }
                    Some(b'<') => self.comment.push(b'<'),
                    _ => {
                        self.reconsume();
                        self.state = State::Comment;
                    }
                },
                State::CommentLessThanBang => {
                    if self.getc() == Some(b'-') {
                        self.state = State::CommentLessThanBangDash;
                    } else {
                        self.reconsume();
                        self.state = State::Comment;
                    }
                }
                State::CommentLessThanBangDash => {
                    if self.getc() == Some(b'-') {
                        self.state = State::CommentLessThanBangDashDash;
                    } else {
                        self.reconsume();
                        self.state = State::CommentEndDash;
                    }
                }
                State::CommentLessThanBangDashDash => {
                    // `>` or EOF go to comment end; anything else too (a nested-comment parse
                    // error), reconsumed there.
                    let _ = self.getc();
                    self.reconsume();
                    self.state = State::CommentEnd;
                }
                State::CommentEndDash => match self.getc() {
                    Some(b'-') => self.state = State::CommentEnd,
                    Some(_) => {
                        self.comment.push(b'-');
                        self.reconsume();
                        self.state = State::Comment;
                    }
                    None => {
                        self.emit_comment();
                        self.emit_eof();
                    }
                },
                State::CommentEnd => match self.getc() {
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_comment();
                    }
                    Some(b'!') => self.state = State::CommentEndBang,
                    Some(b'-') => self.comment.push(b'-'),
                    Some(_) => {
                        self.comment.extend_from_slice(b"--");
                        self.reconsume();
                        self.state = State::Comment;
                    }
                    None => {
                        self.emit_comment();
                        self.emit_eof();
                    }
                },
                State::CommentEndBang => match self.getc() {
                    Some(b'-') => {
                        self.comment.extend_from_slice(b"--!");
                        self.state = State::CommentEndDash;
                    }
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_comment();
                    }
                    Some(_) => {
                        self.comment.extend_from_slice(b"--!");
                        self.reconsume();
                        self.state = State::Comment;
                    }
                    None => {
                        self.emit_comment();
                        self.emit_eof();
                    }
                },
                State::Doctype => match self.getc() {
                    Some(b'\t' | b'\n' | 0x0C | b' ') => self.state = State::BeforeDoctypeName,
                    Some(_) => {
                        self.reconsume();
                        self.state = State::BeforeDoctypeName;
                    }
                    None => {
                        self.doctype.force_quirks = true;
                        self.emit_doctype();
                        self.emit_eof();
                    }
                },
                State::BeforeDoctypeName => match self.getc() {
                    Some(b'\t' | b'\n' | 0x0C | b' ') => {}
                    Some(0) => {
                        self.doctype.name = Some(REPLACEMENT.to_vec());
                        self.state = State::DoctypeName;
                    }
                    Some(b'>') => {
                        self.doctype.force_quirks = true;
                        self.state = State::Data;
                        self.emit_doctype();
                    }
                    Some(c) => {
                        self.doctype.name = Some(vec![lower(c)]);
                        self.state = State::DoctypeName;
                    }
                    None => {
                        self.doctype.force_quirks = true;
                        self.emit_doctype();
                        self.emit_eof();
                    }
                },
                State::DoctypeName => match self.getc() {
                    Some(b'\t' | b'\n' | 0x0C | b' ') => self.state = State::AfterDoctypeName,
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_doctype();
                    }
                    Some(0) => self
                        .doctype
                        .name
                        .get_or_insert_with(Vec::new)
                        .extend_from_slice(REPLACEMENT),
                    Some(c) => self
                        .doctype
                        .name
                        .get_or_insert_with(Vec::new)
                        .push(lower(c)),
                    None => {
                        self.doctype.force_quirks = true;
                        self.emit_doctype();
                        self.emit_eof();
                    }
                },
                State::AfterDoctypeName => self.after_doctype_name(),
                State::AfterDoctypePublicKeyword => self.after_doctype_keyword(true),
                State::AfterDoctypeSystemKeyword => self.after_doctype_keyword(false),
                State::BeforeDoctypePublicId => self.before_doctype_id(true),
                State::BeforeDoctypeSystemId => self.before_doctype_id(false),
                State::DoctypePublicIdDouble => self.doctype_id(true, b'"'),
                State::DoctypePublicIdSingle => self.doctype_id(true, b'\''),
                State::DoctypeSystemIdDouble => self.doctype_id(false, b'"'),
                State::DoctypeSystemIdSingle => self.doctype_id(false, b'\''),
                State::AfterDoctypePublicId => match self.getc() {
                    Some(b'\t' | b'\n' | 0x0C | b' ') => {
                        self.state = State::BetweenDoctypePublicAndSystem;
                    }
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_doctype();
                    }
                    Some(b'"') => {
                        self.doctype.system_id = Some(Vec::new());
                        self.state = State::DoctypeSystemIdDouble;
                    }
                    Some(b'\'') => {
                        self.doctype.system_id = Some(Vec::new());
                        self.state = State::DoctypeSystemIdSingle;
                    }
                    Some(_) => {
                        self.doctype.force_quirks = true;
                        self.reconsume();
                        self.state = State::BogusDoctype;
                    }
                    None => {
                        self.doctype.force_quirks = true;
                        self.emit_doctype();
                        self.emit_eof();
                    }
                },
                State::BetweenDoctypePublicAndSystem => match self.getc() {
                    Some(b'\t' | b'\n' | 0x0C | b' ') => {}
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_doctype();
                    }
                    Some(b'"') => {
                        self.doctype.system_id = Some(Vec::new());
                        self.state = State::DoctypeSystemIdDouble;
                    }
                    Some(b'\'') => {
                        self.doctype.system_id = Some(Vec::new());
                        self.state = State::DoctypeSystemIdSingle;
                    }
                    Some(_) => {
                        self.doctype.force_quirks = true;
                        self.reconsume();
                        self.state = State::BogusDoctype;
                    }
                    None => {
                        self.doctype.force_quirks = true;
                        self.emit_doctype();
                        self.emit_eof();
                    }
                },
                State::AfterDoctypeSystemId => match self.getc() {
                    Some(b'\t' | b'\n' | 0x0C | b' ') => {}
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_doctype();
                    }
                    Some(_) => {
                        self.reconsume();
                        self.state = State::BogusDoctype;
                    }
                    None => {
                        self.doctype.force_quirks = true;
                        self.emit_doctype();
                        self.emit_eof();
                    }
                },
                State::BogusDoctype => match self.getc() {
                    Some(b'>') => {
                        self.state = State::Data;
                        self.emit_doctype();
                    }
                    Some(_) => {}
                    None => {
                        self.emit_doctype();
                        self.emit_eof();
                    }
                },
                State::CdataSection => match self.getc() {
                    Some(b']') => self.state = State::CdataSectionBracket,
                    Some(c) => self.emit_char(c),
                    None => self.emit_eof(),
                },
                State::CdataSectionBracket => {
                    let at = self.prev;
                    if self.getc() == Some(b']') {
                        self.state = State::CdataSectionEnd;
                    } else {
                        self.reconsume();
                        self.emit_bytes(b"]", CharClass::Other, at);
                        self.state = State::CdataSection;
                    }
                }
                State::CdataSectionEnd => {
                    let at = self.prev;
                    match self.getc() {
                        Some(b']') => self.emit_bytes(b"]", CharClass::Other, at.saturating_sub(1)),
                        Some(b'>') => self.state = State::Data,
                        _ => {
                            self.reconsume();
                            self.emit_bytes(b"]]", CharClass::Other, at.saturating_sub(1));
                            self.state = State::CdataSection;
                        }
                    }
                }
            }
        }
    }

    /// Emits a `<` read at `at`.
    fn emit_lt(&mut self, at: usize) {
        self.emit_bytes(b"<", CharClass::Other, at);
    }

    fn data(&mut self) {
        // Fast path: a run of ordinary characters of one class.
        let start = self.pos;
        let input = self.input;
        let mut i = self.pos;
        if let Some(&first) = input.get(i)
            && !matches!(first, b'<' | b'&' | 0 | b'\r')
        {
            let class = class_of(first);
            while i < input.len() {
                let c = input[i];
                if matches!(c, b'<' | b'&' | 0 | b'\r') || class_of(c) != class {
                    break;
                }
                i += 1;
            }
            self.pos = i;
            self.emit_bytes(&input[start..i], class, start);
            return;
        }
        match self.getc() {
            Some(b'&') => self.char_reference(false),
            Some(b'<') => self.state = State::TagOpen,
            Some(c) => self.emit_char(c),
            None => self.emit_eof(),
        }
    }

    fn rcdata(&mut self) {
        let start = self.pos;
        let input = self.input;
        let mut i = start;
        if let Some(&first) = input.get(i)
            && !matches!(first, b'<' | b'&' | 0 | b'\r')
        {
            let class = class_of(first);
            while i < input.len() {
                let c = input[i];
                if matches!(c, b'<' | b'&' | 0 | b'\r') || class_of(c) != class {
                    break;
                }
                i += 1;
            }
            self.pos = i;
            self.emit_bytes(&input[start..i], class, start);
            return;
        }
        match self.getc() {
            Some(b'&') => self.char_reference(false),
            Some(b'<') => self.state = State::RcdataLessThan,
            Some(c) => self.emit_char_or_replacement(c),
            None => self.emit_eof(),
        }
    }

    fn rawtext(&mut self) {
        let start = self.pos;
        let input = self.input;
        let mut i = start;
        if let Some(&first) = input.get(i)
            && !matches!(first, b'<' | 0 | b'\r')
        {
            let class = class_of(first);
            while i < input.len() {
                let c = input[i];
                if matches!(c, b'<' | 0 | b'\r') || class_of(c) != class {
                    break;
                }
                i += 1;
            }
            self.pos = i;
            self.emit_bytes(&input[start..i], class, start);
            return;
        }
        match self.getc() {
            Some(b'<') => self.state = State::RawtextLessThan,
            Some(c) => self.emit_char_or_replacement(c),
            None => self.emit_eof(),
        }
    }

    fn script_data(&mut self) {
        let start = self.pos;
        let input = self.input;
        let mut i = start;
        if let Some(&first) = input.get(i)
            && !matches!(first, b'<' | 0 | b'\r')
        {
            let class = class_of(first);
            while i < input.len() {
                let c = input[i];
                if matches!(c, b'<' | 0 | b'\r') || class_of(c) != class {
                    break;
                }
                i += 1;
            }
            self.pos = i;
            self.emit_bytes(&input[start..i], class, start);
            return;
        }
        match self.getc() {
            Some(b'<') => self.state = State::ScriptDataLessThan,
            Some(c) => self.emit_char_or_replacement(c),
            None => self.emit_eof(),
        }
    }

    fn tag_open(&mut self) {
        let lt = self.prev;
        match self.getc() {
            Some(b'!') => self.state = State::MarkupDeclarationOpen,
            Some(b'/') => self.state = State::EndTagOpen,
            Some(c) if c.is_ascii_alphabetic() => {
                self.new_tag(false, lt);
                self.reconsume();
                self.state = State::TagName;
            }
            Some(b'?') => {
                self.comment.clear();
                self.comment_start = lt;
                self.reconsume();
                self.state = State::BogusComment;
            }
            Some(_) => {
                self.reconsume();
                self.emit_lt(lt);
                self.state = State::Data;
            }
            None => {
                self.emit_lt(lt);
                self.emit_eof();
            }
        }
    }

    fn end_tag_open(&mut self) {
        let lt = self.prev.saturating_sub(1);
        match self.getc() {
            Some(c) if c.is_ascii_alphabetic() => {
                self.new_tag(true, lt);
                self.reconsume();
                self.state = State::TagName;
            }
            Some(b'>') => self.state = State::Data,
            Some(_) => {
                self.comment.clear();
                self.comment_start = lt;
                self.reconsume();
                self.state = State::BogusComment;
            }
            None => {
                self.emit_bytes(b"</", CharClass::Other, lt);
                self.emit_eof();
            }
        }
    }

    fn tag_name(&mut self) {
        let input = self.input;
        let start = self.pos;
        let mut i = start;
        while i < input.len() && input[i].is_ascii_lowercase() {
            i += 1;
        }
        if i > start {
            self.tag.name.extend_from_slice(&input[start..i]);
            self.pos = i;
            self.tag.attrs_end = i;
            return;
        }
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => self.state = State::BeforeAttrName,
            Some(b'/') => {
                self.tag.attrs_end = self.prev;
                self.state = State::SelfClosingStartTag;
            }
            Some(b'>') => {
                self.tag.attrs_end = self.prev;
                self.state = State::Data;
                self.emit_tag();
            }
            Some(0) => {
                self.tag.name.extend_from_slice(REPLACEMENT);
                self.tag.attrs_end = self.pos;
            }
            Some(c) => {
                self.tag.name.push(lower(c));
                self.tag.attrs_end = self.pos;
            }
            None => self.emit_eof(),
        }
    }

    fn raw_less_than(&mut self, back: State, end_open: State) {
        let lt = self.prev;
        if self.getc() == Some(b'/') {
            self.temp.clear();
            self.state = end_open;
        } else {
            self.reconsume();
            self.emit_lt(lt);
            self.state = back;
        }
    }

    fn raw_end_tag_open(&mut self, back: State, name: State) {
        let lt = self.prev.saturating_sub(1);
        match self.getc() {
            Some(c) if c.is_ascii_alphabetic() => {
                self.new_tag(true, lt);
                self.reconsume();
                self.state = name;
            }
            _ => {
                self.reconsume();
                self.emit_bytes(b"</", CharClass::Other, lt);
                self.state = back;
            }
        }
    }

    fn raw_end_tag_name(&mut self, back: State) {
        let c = self.getc();
        match c {
            Some(b'\t' | b'\n' | 0x0C | b' ') if self.is_appropriate_end_tag() => {
                self.state = State::BeforeAttrName;
                return;
            }
            Some(b'/') if self.is_appropriate_end_tag() => {
                self.state = State::SelfClosingStartTag;
                return;
            }
            Some(b'>') if self.is_appropriate_end_tag() => {
                self.state = State::Data;
                self.emit_tag();
                return;
            }
            Some(c) if c.is_ascii_alphabetic() => {
                self.tag.name.push(lower(c));
                self.tag.attrs_end = self.pos;
                self.temp.push(c);
                return;
            }
            _ => {}
        }
        // Anything else: `</` and the buffer are text.
        let start = self.tag.start;
        self.reconsume();
        let mut text = b"</".to_vec();
        text.extend_from_slice(&self.temp);
        self.emit_bytes(&text, CharClass::Other, start);
        self.state = back;
    }

    fn script_less_than(&mut self) {
        let lt = self.prev;
        match self.getc() {
            Some(b'/') => {
                self.temp.clear();
                self.state = State::ScriptDataEndTagOpen;
            }
            Some(b'!') => {
                self.state = State::ScriptDataEscapeStart;
                self.emit_bytes(b"<!", CharClass::Other, lt);
            }
            _ => {
                self.reconsume();
                self.emit_lt(lt);
                self.state = State::ScriptData;
            }
        }
    }

    fn double_escape(&mut self, on_script: State, otherwise: State) {
        match self.getc() {
            Some(c @ (b'\t' | b'\n' | 0x0C | b' ' | b'/' | b'>')) => {
                self.state = if self.temp == b"script" {
                    on_script
                } else {
                    otherwise
                };
                self.emit_char(c);
            }
            Some(c) if c.is_ascii_alphabetic() => {
                self.temp.push(lower(c));
                self.emit_char(c);
            }
            _ => {
                self.reconsume();
                self.state = otherwise;
            }
        }
    }

    fn before_attr_name(&mut self) {
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => {}
            Some(b'/' | b'>') | None => {
                self.reconsume();
                self.state = State::AfterAttrName;
            }
            Some(b'=') => {
                self.start_attr();
                self.tag.attr_name.push(b'=');
                self.tag.attr_name_end = self.pos;
                self.state = State::AttrName;
            }
            Some(_) => {
                self.start_attr();
                self.reconsume();
                self.state = State::AttrName;
            }
        }
    }

    fn attr_name(&mut self) {
        let input = self.input;
        let start = self.pos;
        let mut i = start;
        while i < input.len() && (input[i].is_ascii_lowercase() || input[i] == b'-') {
            i += 1;
        }
        if i > start {
            self.tag.attr_name.extend_from_slice(&input[start..i]);
            self.pos = i;
            self.tag.attr_name_end = i;
            return;
        }
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ' | b'/' | b'>') | None => {
                self.reconsume();
                self.state = State::AfterAttrName;
            }
            Some(b'=') => self.state = State::BeforeAttrValue,
            Some(0) => {
                self.tag.attr_name.extend_from_slice(REPLACEMENT);
                self.tag.attr_name_end = self.pos;
            }
            Some(c) => {
                self.tag.attr_name.push(lower(c));
                self.tag.attr_name_end = self.pos;
            }
        }
    }

    fn after_attr_name(&mut self) {
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => {}
            Some(b'/') => {
                self.finish_attr();
                self.state = State::SelfClosingStartTag;
            }
            Some(b'=') => self.state = State::BeforeAttrValue,
            Some(b'>') => {
                self.state = State::Data;
                self.emit_tag();
            }
            Some(_) => {
                self.start_attr();
                self.reconsume();
                self.state = State::AttrName;
            }
            None => self.emit_eof(),
        }
    }

    fn before_attr_value(&mut self) {
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => {}
            Some(b'"') => {
                self.tag.attr_quote = b'"';
                self.tag.attr_value_start = self.pos;
                self.tag.attr_value_end = Some(self.pos);
                self.state = State::AttrValueDouble;
            }
            Some(b'\'') => {
                self.tag.attr_quote = b'\'';
                self.tag.attr_value_start = self.pos;
                self.tag.attr_value_end = Some(self.pos);
                self.state = State::AttrValueSingle;
            }
            Some(b'>') => {
                // A missing value: the attribute's value is empty.
                self.state = State::Data;
                self.emit_tag();
            }
            _ => {
                self.reconsume();
                self.tag.attr_value_start = self.pos;
                self.tag.attr_value_end = Some(self.pos);
                self.state = State::AttrValueUnquoted;
            }
        }
    }

    fn attr_value_quoted(&mut self, quote: u8) {
        // Fast path over ordinary bytes.
        let input = self.input;
        let start = self.pos;
        let mut i = start;
        while i < input.len() && !matches!(input[i], b'&' | 0 | b'\r') && input[i] != quote {
            i += 1;
        }
        if i > start {
            self.tag.attr_value.extend_from_slice(&input[start..i]);
            self.pos = i;
            self.tag.attr_value_end = Some(i);
            return;
        }
        match self.getc() {
            Some(c) if c == quote => self.state = State::AfterAttrValueQuoted,
            Some(b'&') => self.char_reference(true),
            Some(0) => self.tag.attr_value.extend_from_slice(REPLACEMENT),
            Some(c) => self.tag.attr_value.push(c),
            None => {
                self.emit_eof();
                return;
            }
        }
        if self.state != State::AfterAttrValueQuoted {
            self.tag.attr_value_end = Some(self.pos);
        }
    }

    fn attr_value_unquoted(&mut self) {
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => {
                self.finish_attr();
                self.state = State::BeforeAttrName;
                return;
            }
            Some(b'&') => self.char_reference(true),
            Some(b'>') => {
                self.state = State::Data;
                self.emit_tag();
                return;
            }
            Some(0) => self.tag.attr_value.extend_from_slice(REPLACEMENT),
            Some(c) => self.tag.attr_value.push(c),
            None => {
                self.emit_eof();
                return;
            }
        }
        self.tag.attr_value_end = Some(self.pos);
    }

    fn bogus_comment(&mut self) {
        match self.getc() {
            Some(b'>') => {
                self.state = State::Data;
                self.emit_comment();
            }
            Some(0) => self.comment.extend_from_slice(REPLACEMENT),
            Some(c) => self.comment.push(c),
            None => {
                self.emit_comment();
                self.emit_eof();
            }
        }
    }

    fn markup_declaration_open(&mut self) {
        let lt = self.prev.saturating_sub(1);
        if self.starts_with(b"--") {
            self.pos += 2;
            self.comment.clear();
            self.comment_start = lt;
            self.state = State::CommentStart;
        } else if self.starts_with_ci(b"DOCTYPE") {
            self.pos += 7;
            self.doctype = DoctypeBuf {
                start: lt,
                ..DoctypeBuf::default()
            };
            self.state = State::Doctype;
        } else if self.starts_with(b"[CDATA[") {
            self.pos += 7;
            if self.allow_cdata {
                self.state = State::CdataSection;
            } else {
                self.comment.clear();
                self.comment.extend_from_slice(b"[CDATA[");
                self.comment_start = lt;
                self.state = State::BogusComment;
            }
        } else {
            self.comment.clear();
            self.comment_start = lt;
            self.state = State::BogusComment;
        }
    }

    fn comment_state(&mut self) {
        let input = self.input;
        let start = self.pos;
        let mut i = start;
        while i < input.len() && !matches!(input[i], b'<' | b'-' | 0 | b'\r') {
            i += 1;
        }
        if i > start {
            self.comment.extend_from_slice(&input[start..i]);
            self.pos = i;
            return;
        }
        match self.getc() {
            Some(b'<') => {
                self.comment.push(b'<');
                self.state = State::CommentLessThan;
            }
            Some(b'-') => self.state = State::CommentEndDash,
            Some(0) => self.comment.extend_from_slice(REPLACEMENT),
            Some(c) => self.comment.push(c),
            None => {
                self.emit_comment();
                self.emit_eof();
            }
        }
    }

    fn after_doctype_name(&mut self) {
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => {}
            Some(b'>') => {
                self.state = State::Data;
                self.emit_doctype();
            }
            Some(_) => {
                self.reconsume();
                if self.starts_with_ci(b"PUBLIC") {
                    self.pos += 6;
                    self.state = State::AfterDoctypePublicKeyword;
                } else if self.starts_with_ci(b"SYSTEM") {
                    self.pos += 6;
                    self.state = State::AfterDoctypeSystemKeyword;
                } else {
                    self.doctype.force_quirks = true;
                    self.state = State::BogusDoctype;
                }
            }
            None => {
                self.doctype.force_quirks = true;
                self.emit_doctype();
                self.emit_eof();
            }
        }
    }

    fn set_id(&mut self, public: bool) {
        if public {
            self.doctype.public_id = Some(Vec::new());
        } else {
            self.doctype.system_id = Some(Vec::new());
        }
    }

    fn after_doctype_keyword(&mut self, public: bool) {
        let (double, single, before) = if public {
            (
                State::DoctypePublicIdDouble,
                State::DoctypePublicIdSingle,
                State::BeforeDoctypePublicId,
            )
        } else {
            (
                State::DoctypeSystemIdDouble,
                State::DoctypeSystemIdSingle,
                State::BeforeDoctypeSystemId,
            )
        };
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => self.state = before,
            Some(b'"') => {
                self.set_id(public);
                self.state = double;
            }
            Some(b'\'') => {
                self.set_id(public);
                self.state = single;
            }
            Some(b'>') => {
                self.doctype.force_quirks = true;
                self.state = State::Data;
                self.emit_doctype();
            }
            Some(_) => {
                self.doctype.force_quirks = true;
                self.reconsume();
                self.state = State::BogusDoctype;
            }
            None => {
                self.doctype.force_quirks = true;
                self.emit_doctype();
                self.emit_eof();
            }
        }
    }

    fn before_doctype_id(&mut self, public: bool) {
        let (double, single) = if public {
            (State::DoctypePublicIdDouble, State::DoctypePublicIdSingle)
        } else {
            (State::DoctypeSystemIdDouble, State::DoctypeSystemIdSingle)
        };
        match self.getc() {
            Some(b'\t' | b'\n' | 0x0C | b' ') => {}
            Some(b'"') => {
                self.set_id(public);
                self.state = double;
            }
            Some(b'\'') => {
                self.set_id(public);
                self.state = single;
            }
            Some(b'>') => {
                self.doctype.force_quirks = true;
                self.state = State::Data;
                self.emit_doctype();
            }
            Some(_) => {
                self.doctype.force_quirks = true;
                self.reconsume();
                self.state = State::BogusDoctype;
            }
            None => {
                self.doctype.force_quirks = true;
                self.emit_doctype();
                self.emit_eof();
            }
        }
    }

    fn doctype_id(&mut self, public: bool, quote: u8) {
        let after = if public {
            State::AfterDoctypePublicId
        } else {
            State::AfterDoctypeSystemId
        };
        let c = self.getc();
        match c {
            Some(c) if c == quote => self.state = after,
            Some(0) => {
                let id = if public {
                    &mut self.doctype.public_id
                } else {
                    &mut self.doctype.system_id
                };
                id.get_or_insert_with(Vec::new)
                    .extend_from_slice(REPLACEMENT);
            }
            Some(b'>') => {
                self.doctype.force_quirks = true;
                self.state = State::Data;
                self.emit_doctype();
            }
            Some(c) => {
                let id = if public {
                    &mut self.doctype.public_id
                } else {
                    &mut self.doctype.system_id
                };
                id.get_or_insert_with(Vec::new).push(c);
            }
            None => {
                self.doctype.force_quirks = true;
                self.emit_doctype();
                self.emit_eof();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tokens(text: &str) -> Vec<Token> {
        let mut t = Tokenizer::new(text);
        let mut out = Vec::new();
        loop {
            let token = t.next_token();
            let eof = matches!(token, Token::Eof { .. });
            out.push(token);
            if eof {
                return out;
            }
        }
    }

    fn text_of(tokens: &[Token]) -> String {
        tokens
            .iter()
            .filter_map(|t| match t {
                Token::Chars { text, .. } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn canvas_el_002_attribute_references_without_semicolon() {
        let t = tokens(r#"<a title="x&ampy" alt="x&amp;y" b="&amp=" c="&notit;">"#);
        let Token::StartTag(tag) = &t[0] else {
            panic!()
        };
        assert_eq!(tag.attrs[0].value, "x&ampy");
        assert_eq!(tag.attrs[1].value, "x&y");
        assert_eq!(tag.attrs[2].value, "&amp=");
        assert_eq!(tag.attrs[3].value, "&notit;");
    }

    #[test]
    fn canvas_el_002_text_references() {
        assert_eq!(text_of(&tokens("x&amp;y")), "x&y");
        assert_eq!(text_of(&tokens("&#x80;")), "€");
        assert_eq!(
            text_of(&tokens("&#0;&#xD800;&#x110000;")),
            "\u{FFFD}\u{FFFD}\u{FFFD}"
        );
        assert_eq!(text_of(&tokens("&notit;")), "¬it;");
        assert_eq!(
            text_of(&tokens("&ampx &AMP; &unknown; &#; &#x;")),
            "&x & &unknown; &#; &#x;"
        );
        assert_eq!(text_of(&tokens("&acE;")), "\u{223E}\u{333}");
        assert_eq!(text_of(&tokens("&#65&#x42;")), "AB");
    }

    #[test]
    fn canvas_el_002_crlf_reads_as_lf_and_spans_keep_cr() {
        let t = tokens("a\r\nb\rc");
        assert_eq!(text_of(&t), "a\nb\nc");
        let spans: Vec<_> = t
            .iter()
            .filter_map(|t| match t {
                Token::Chars { span, .. } => Some(*span),
                _ => None,
            })
            .collect();
        assert_eq!(spans.first().unwrap().start, 0);
        assert_eq!(spans.last().unwrap().end, 6);
    }

    #[test]
    fn canvas_el_002_attribute_spans() {
        let src = r#"<p class="a b" id=x hidden data-q='y'/>"#;
        let t = tokens(src);
        let Token::StartTag(tag) = &t[0] else {
            panic!()
        };
        assert!(tag.self_closing);
        assert_eq!(tag.span, Span::new(0, src.len()));
        assert_eq!(&src[tag.attrs[0].span.range()], r#"class="a b""#);
        assert_eq!(&src[tag.attrs[0].value_span.unwrap().range()], "a b");
        assert_eq!(&src[tag.attrs[1].span.range()], "id=x");
        assert_eq!(&src[tag.attrs[2].span.range()], "hidden");
        assert_eq!(&src[tag.attrs[3].span.range()], "data-q='y'");
        assert_eq!(tag.attrs_end as usize, src.len() - 2);
    }

    #[test]
    fn canvas_el_002_comments_and_doctype() {
        let t = tokens(
            "<!DOCTYPE html PUBLIC \"-//W3C//DTD HTML 4.01//EN\"><!-- a -- b --><!--><?x><!a>",
        );
        let Token::Doctype(d) = &t[0] else { panic!() };
        assert_eq!(d.name.as_deref(), Some("html"));
        assert_eq!(d.public_id.as_deref(), Some("-//W3C//DTD HTML 4.01//EN"));
        assert!(d.system_id.is_none());
        let comments: Vec<_> = t
            .iter()
            .filter_map(|t| match t {
                Token::Comment { text, .. } => Some(text.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(comments, vec![" a -- b ", "", "?x", "a"]);
    }

    #[test]
    fn canvas_el_002_script_states() {
        let mut t = Tokenizer::new("<!--<script>x</script>--></script>z");
        t.state = State::ScriptData;
        t.set_last_start("script");
        let mut text = String::new();
        loop {
            match t.next_token() {
                Token::Chars { text: s, .. } => text.push_str(&s),
                Token::EndTag(tag) => {
                    assert_eq!(tag.name, "script");
                    break;
                }
                other => panic!("{other:?}"),
            }
        }
        assert_eq!(text, "<!--<script>x</script>-->");
    }

    #[test]
    fn canvas_el_002_rcdata_end_tag() {
        let mut t = Tokenizer::new("a</titlex></TITLE >");
        t.state = State::Rcdata;
        t.set_last_start("title");
        let Token::Chars { text, .. } = t.next_token() else {
            panic!()
        };
        let mut all = text;
        loop {
            match t.next_token() {
                Token::Chars { text, .. } => all.push_str(&text),
                Token::EndTag(tag) => {
                    assert_eq!(tag.name, "title");
                    break;
                }
                other => panic!("{other:?}"),
            }
        }
        assert_eq!(all, "a</titlex>");
    }
}
