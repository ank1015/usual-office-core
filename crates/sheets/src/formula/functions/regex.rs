//! A compact backtracking bytecode for text formulas. Matching has an explicit
//! stack and a shared work budget, including nested assertions.
use super::super::eval::{MAX_ARRAY, TextOutput};
use super::{Array, Call, Operand, Result, array};
use crate::{FormulaError as Code, Value};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

#[derive(Clone)]
enum SetItem {
    Range(char, char),
    Class(char),
    Property(Property, bool),
}
#[derive(Clone, Copy)]
enum Property {
    Letter,
    Upper,
    Lower,
    Number,
    Ascii,
    Space,
}
impl Property {
    fn named(name: &str) -> Result<Self> {
        match name {
            "L" | "Letter" => Ok(Self::Letter),
            "Lu" | "Uppercase_Letter" => Ok(Self::Upper),
            "Ll" | "Lowercase_Letter" => Ok(Self::Lower),
            "N" | "Number" => Ok(Self::Number),
            "ASCII" => Ok(Self::Ascii),
            "Xps" | "Xsp" => Ok(Self::Space),
            _ => Err(Code::Value),
        }
    }
    fn matches(self, ch: char) -> bool {
        match self {
            Self::Letter => ch.is_alphabetic(),
            Self::Upper => ch.is_uppercase(),
            Self::Lower => ch.is_lowercase(),
            Self::Number => ch.is_numeric(),
            Self::Ascii => ch.is_ascii(),
            Self::Space => ch.is_whitespace(),
        }
    }
}
#[derive(Clone)]
enum Atom {
    Set(Vec<SetItem>, bool),
    Any,
    Boundary(bool),
    Start(bool),
    End(bool, bool),
    Back(usize),
    Group(usize, Vec<Vec<Term>>),
    Assert(bool, bool, Vec<Vec<Term>>),
}
#[derive(Clone, Copy, Default)]
struct Flags {
    insensitive: bool,
    multiline: bool,
    dot_all: bool,
}
#[derive(Clone)]
struct Term {
    flags: Flags,
    atom: Atom,
    min: usize,
    max: Option<usize>,
    greedy: bool,
}
struct Parser {
    flags: Flags,
    chars: Vec<char>,
    i: usize,
    groups: usize,
    names: HashMap<String, usize>,
}
impl Parser {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.i).copied()
    }
    fn next(&mut self) -> Result<char> {
        let c = self.peek().ok_or(Code::Value)?;
        self.i += 1;
        Ok(c)
    }
    fn take(&mut self, c: char) -> bool {
        if self.peek() == Some(c) {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn integer(&mut self) -> Result<usize> {
        let start = self.i;
        let mut n = 0usize;
        while let Some(d) = self.peek().and_then(|c| c.to_digit(10)) {
            self.i += 1;
            n = n.saturating_mul(10).saturating_add(d as usize);
        }
        if start == self.i || n > 32767 {
            Err(Code::Value)
        } else {
            Ok(n)
        }
    }
    fn alternatives(&mut self, depth: usize) -> Result<Vec<Vec<Term>>> {
        if depth > 48 {
            return Err(Code::Value);
        }
        let mut options = Vec::new();
        loop {
            let mut sequence = Vec::new();
            while !matches!(self.peek(), None | Some(')' | '|')) {
                let flags = self.flags;
                let atom = self.atom(depth)?;
                let (min, max) = match self.peek() {
                    Some('*') => {
                        self.i += 1;
                        (0, None)
                    }
                    Some('+') => {
                        self.i += 1;
                        (1, None)
                    }
                    Some('?') => {
                        self.i += 1;
                        (0, Some(1))
                    }
                    Some('{') if self.chars.get(self.i + 1).is_some_and(char::is_ascii_digit) => {
                        self.i += 1;
                        let min = self.integer()?;
                        let max = if self.take(',') {
                            if self.peek() == Some('}') {
                                None
                            } else {
                                Some(self.integer()?)
                            }
                        } else {
                            Some(min)
                        };
                        if !self.take('}') || max.is_some_and(|n| n < min) {
                            return Err(Code::Value);
                        }
                        (min, max)
                    }
                    _ => (1, Some(1)),
                };
                sequence.push(Term {
                    flags,
                    atom,
                    min,
                    max,
                    greedy: !self.take('?'),
                });
            }
            options.push(sequence);
            if !self.take('|') {
                break;
            }
        }
        Ok(options)
    }
    fn literal(c: char) -> Atom {
        Atom::Set(vec![SetItem::Range(c, c)], false)
    }
    fn delimited(&mut self, end: char) -> Result<String> {
        let start = self.i;
        while self.peek().is_some_and(|ch| ch != end) {
            self.i += 1;
        }
        if !self.take(end) || self.i == start + 1 {
            return Err(Code::Value);
        }
        Ok(self.chars[start..self.i - 1].iter().collect())
    }
    fn escape(&mut self) -> Result<SetItem> {
        let c = self.next()?;
        if matches!(c, 'p' | 'P') {
            let name = if self.take('{') {
                self.delimited('}')?
            } else {
                self.next()?.to_string()
            };
            return Ok(SetItem::Property(Property::named(&name)?, c == 'P'));
        }
        if c == 'x' {
            let hex = if self.take('{') {
                self.delimited('}')?
            } else {
                [self.next()?, self.next()?].iter().collect()
            };
            let ch = u32::from_str_radix(&hex, 16)
                .ok()
                .and_then(char::from_u32)
                .ok_or(Code::Value)?;
            return Ok(SetItem::Range(ch, ch));
        }
        if "dDsSwW".contains(c) {
            return Ok(SetItem::Class(c));
        }
        let c = match c {
            'n' => '\n',
            'r' => '\r',
            't' => '\t',
            'f' => '\u{c}',
            'b' => '\u{8}',
            c if !c.is_ascii_alphanumeric() => c,
            _ => return Err(Code::Value),
        };
        Ok(SetItem::Range(c, c))
    }
    fn item(&mut self) -> Result<SetItem> {
        if self.take('\\') {
            self.escape()
        } else {
            let c = self.next()?;
            Ok(SetItem::Range(c, c))
        }
    }
    fn read_flags(&mut self) {
        let mut enabled = true;
        while let Some(ch) = self.peek() {
            match ch {
                'i' => self.flags.insensitive = enabled,
                'm' => self.flags.multiline = enabled,
                's' => self.flags.dot_all = enabled,
                '-' => enabled = false,
                _ => break,
            }
            self.i += 1;
        }
    }
    fn group(&mut self, depth: usize) -> Result<Atom> {
        let previous = self.flags;
        let mut capture = true;
        let mut assertion = None;
        let mut name = None;
        if self.take('?') {
            capture = false;
            if matches!(self.peek(), Some('i' | 'm' | 's' | '-')) {
                self.read_flags();
                if self.take(')') {
                    return Ok(Atom::Group(0, vec![vec![]]));
                }
                if !self.take(':') {
                    return Err(Code::Value);
                }
            } else if !self.take(':') {
                let behind = self.take('<');
                if behind && !matches!(self.peek(), Some('=' | '!')) {
                    capture = true;
                    name = Some(self.delimited('>')?);
                } else {
                    let positive = match self.next()? {
                        '=' => true,
                        '!' => false,
                        _ => return Err(Code::Value),
                    };
                    assertion = Some((positive, behind));
                }
            }
        }
        let index = if capture {
            self.groups += 1;
            if self.groups > 128 {
                return Err(Code::Value);
            }
            self.groups
        } else {
            0
        };
        if let Some(name) = name
            && (name.chars().next().is_some_and(|c| c.is_ascii_digit())
                || !name.chars().all(|c| c.is_alphanumeric() || c == '_')
                || self.names.insert(name, index).is_some())
        {
            return Err(Code::Value);
        }
        let body = self.alternatives(depth + 1)?;
        self.flags = previous;
        if !self.take(')') {
            return Err(Code::Value);
        }
        if let Some((positive, behind)) = assertion {
            Ok(Atom::Assert(positive, behind, body))
        } else {
            Ok(Atom::Group(index, body))
        }
    }
    fn atom(&mut self, depth: usize) -> Result<Atom> {
        Ok(match self.next()? {
            '(' => self.group(depth)?,
            '[' => {
                let negated = self.take('^');
                let mut items = Vec::new();
                while self.peek().is_some() && (items.is_empty() || self.peek() != Some(']')) {
                    let first = self.item()?;
                    if self.peek() == Some('-') && self.chars.get(self.i + 1) != Some(&']') {
                        self.i += 1;
                        let second = self.item()?;
                        match (first, second) {
                            (SetItem::Range(a, _), SetItem::Range(b, _)) if a <= b => {
                                items.push(SetItem::Range(a, b));
                            }
                            _ => return Err(Code::Value),
                        }
                    } else {
                        items.push(first);
                    }
                }
                if !self.take(']') {
                    return Err(Code::Value);
                }
                Atom::Set(items, negated)
            }
            '\\' => match self.peek() {
                Some('b' | 'B') => Atom::Boundary(self.next()? == 'b'),
                Some('A') => {
                    self.i += 1;
                    Atom::Start(true)
                }
                Some('z' | 'Z') => Atom::End(true, self.next()? == 'z'),
                Some('k') => {
                    self.i += 1;
                    if !self.take('<') {
                        return Err(Code::Value);
                    }
                    let name = self.delimited('>')?;
                    Atom::Back(*self.names.get(&name).ok_or(Code::Value)?)
                }
                Some('1'..='9') => Atom::Back(self.integer()?),
                _ => Atom::Set(vec![self.escape()?], false),
            },
            '.' => Atom::Any,
            '^' => Atom::Start(false),
            '$' => Atom::End(false, false),
            '*' | '+' | '?' => return Err(Code::Value),
            c => Self::literal(c),
        })
    }
}

enum Inst {
    Test(Atom, Flags, usize),
    Split(usize, usize),
    Save(usize, usize),
    Look(bool, bool, usize, usize),
    Match,
}
struct Program {
    code: Vec<Inst>,
    groups: usize,
}
impl Program {
    fn emit(&mut self, inst: Inst) -> Result<usize> {
        if self.code.len() >= 32768 {
            return Err(Code::Value);
        }
        let addr = self.code.len();
        self.code.push(inst);
        Ok(addr)
    }
    fn options(&mut self, options: &[Vec<Term>], end: usize) -> Result<usize> {
        let mut alternative = None;
        for seq in options.iter().rev() {
            let mut pc = end;
            for term in seq.iter().rev() {
                if let Some(max) = term.max {
                    for _ in term.min..max {
                        let body = self.atom(&term.atom, term.flags, pc)?;
                        pc = self.split(body, pc, term.greedy)?;
                    }
                } else {
                    let split = self.emit(Inst::Match)?;
                    let body = self.atom(&term.atom, term.flags, split)?;
                    self.code[split] = if term.greedy {
                        Inst::Split(body, pc)
                    } else {
                        Inst::Split(pc, body)
                    };
                    pc = split;
                }
                for _ in 0..term.min {
                    pc = self.atom(&term.atom, term.flags, pc)?;
                }
            }
            alternative = Some(if let Some(other) = alternative {
                self.emit(Inst::Split(pc, other))?
            } else {
                pc
            });
        }
        alternative.ok_or(Code::Value)
    }
    fn split(&mut self, a: usize, b: usize, first: bool) -> Result<usize> {
        self.emit(if first {
            Inst::Split(a, b)
        } else {
            Inst::Split(b, a)
        })
    }
    fn atom(&mut self, atom: &Atom, flags: Flags, end: usize) -> Result<usize> {
        match atom {
            Atom::Group(0, body) => self.options(body, end),
            Atom::Group(i, body) => {
                let stop = self.emit(Inst::Save(2 * i + 1, end))?;
                let body = self.options(body, stop)?;
                self.emit(Inst::Save(2 * i, body))
            }
            Atom::Assert(pos, behind, body) => {
                let body = self.options(body, 0)?;
                self.emit(Inst::Look(*pos, *behind, body, end))
            }
            _ => self.emit(Inst::Test(atom.clone(), flags, end)),
        }
    }
}
struct Subject<'a> {
    text: &'a str,
    chars: Vec<char>,
    offset: Vec<usize>,
}
impl<'a> Subject<'a> {
    fn new(text: &'a str) -> Self {
        Self {
            text,
            chars: text.chars().collect(),
            offset: text
                .char_indices()
                .map(|(i, _)| i)
                .chain([text.len()])
                .collect(),
        }
    }
    fn slice(&self, a: usize, b: usize) -> &str {
        &self.text[self.offset[a]..self.offset[b]]
    }
}
type Captures = Rc<Vec<Option<usize>>>;
fn word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}
impl Flags {
    fn eq(self, a: char, b: char) -> bool {
        a == b || self.insensitive && a.to_lowercase().eq(b.to_lowercase())
    }
    fn test(self, atom: &Atom, s: &Subject, at: usize, caps: &[Option<usize>]) -> Option<usize> {
        let ch = s.chars.get(at).copied();
        let pass = match atom {
            Atom::Start(absolute) => {
                return (at == 0 || !absolute && self.multiline && s.chars[at - 1] == '\n')
                    .then_some(at);
            }
            Atom::End(absolute, strict) => {
                return (at == s.chars.len()
                    || ch == Some('\n')
                        && (!strict && at + 1 == s.chars.len() || !absolute && self.multiline))
                    .then_some(at);
            }
            Atom::Boundary(boundary) => {
                return ((at > 0 && word(s.chars[at - 1])) ^ ch.is_some_and(word) == *boundary)
                    .then_some(at);
            }
            Atom::Back(i) => {
                let lo = (*caps.get(2 * i)?)?;
                let hi = (*caps.get(2 * i + 1)?)?;
                let end = at + hi - lo;
                return s
                    .chars
                    .get(at..end)?
                    .iter()
                    .zip(&s.chars[lo..hi])
                    .all(|(&a, &b)| self.eq(a, b))
                    .then_some(end);
            }
            Atom::Any => ch? != '\n' || self.dot_all,
            Atom::Set(items, negated) => {
                let c = ch?;
                let member = items.iter().any(|item| match item {
                    SetItem::Range(a, b) => {
                        let contains = |v| (*a..=*b).contains(&v);
                        contains(c)
                            || self.insensitive
                                && (c.to_lowercase().any(contains)
                                    || c.to_uppercase().any(contains))
                    }
                    SetItem::Property(kind, negated) => kind.matches(c) != *negated,
                    SetItem::Class(kind) => {
                        let yes = match kind.to_ascii_lowercase() {
                            'd' => c.is_ascii_digit(),
                            's' => c.is_whitespace(),
                            _ => word(c),
                        };
                        yes != kind.is_ascii_uppercase()
                    }
                });
                member != *negated
            }
            _ => unreachable!(),
        };
        pass.then_some(at + 1)
    }
}
impl Program {
    fn matched(
        &self,
        entry: usize,
        start: usize,
        s: &Subject,
        caps: Captures,
        stop: Option<usize>,
        budget: &mut usize,
    ) -> Result<Option<(usize, Captures)>> {
        let mut stack = vec![(entry, start, caps)];
        let mut seen = HashSet::new();
        while let Some((mut pc, mut at, mut caps)) = stack.pop() {
            loop {
                *budget = budget.checked_sub(1).ok_or(Code::Value)?;
                match &self.code[pc] {
                    Inst::Match => {
                        if stop.is_none_or(|end| end == at) {
                            return Ok(Some((at, caps)));
                        }
                        break;
                    }
                    Inst::Split(first, second) => {
                        if !seen.insert((pc, at, caps.clone())) {
                            break;
                        }
                        if seen.len().saturating_mul(caps.len()) > MAX_ARRAY {
                            return Err(Code::Value);
                        }
                        stack.push((*second, at, caps.clone()));
                        pc = *first;
                    }
                    Inst::Save(i, next) => {
                        Rc::make_mut(&mut caps)[*i] = Some(at);
                        pc = *next;
                    }
                    Inst::Look(positive, behind, body, next) => {
                        let mut hit = None;
                        for start in (if *behind { 0 } else { at }..=at).rev() {
                            hit = self.matched(
                                *body,
                                start,
                                s,
                                caps.clone(),
                                behind.then_some(at),
                                budget,
                            )?;
                            if hit.is_some() {
                                break;
                            }
                        }
                        if hit.is_some() != *positive {
                            break;
                        }
                        if let Some((_, matched)) = hit {
                            caps = matched;
                        }
                        pc = *next;
                    }
                    Inst::Test(atom, flags, next) => {
                        if let Some(end) = flags.test(atom, s, at, &caps) {
                            at = end;
                            pc = *next;
                        } else {
                            break;
                        }
                    }
                }
            }
        }
        Ok(None)
    }
    fn matches(&self, entry: usize, s: &Subject, first: bool) -> Result<Vec<Captures>> {
        let mut budget = 2_000_000;
        let mut pos = 0;
        let mut matches = Vec::new();
        let empty = Rc::new(vec![None; 2 * (self.groups + 1)]);
        while pos <= s.chars.len() {
            if let Some((end, mut caps)) =
                self.matched(entry, pos, s, empty.clone(), None, &mut budget)?
            {
                Rc::make_mut(&mut caps)[0] = Some(pos);
                Rc::make_mut(&mut caps)[1] = Some(end);
                if (matches.len() + 1).saturating_mul(caps.len()) > MAX_ARRAY {
                    return Err(Code::Value);
                }
                matches.push(caps);
                if first {
                    break;
                }
                pos = end.max(pos + 1);
            } else {
                pos += 1;
            }
        }
        Ok(matches)
    }
}
fn capture<'a>(s: &'a Subject, caps: &[Option<usize>], i: usize) -> &'a str {
    match (caps.get(i * 2), caps.get(i * 2 + 1)) {
        (Some(Some(a)), Some(Some(b))) => s.slice(*a, *b),
        _ => "",
    }
}
fn replace(
    s: &Subject,
    matches: &[Captures],
    replacement: &str,
    occurrence: i64,
) -> Result<Operand> {
    let n = i64::try_from(matches.len()).expect("text length");
    let mut last = 0;
    let mut out = TextOutput::default();
    for (m, caps) in matches.iter().enumerate() {
        let index = i64::try_from(m).expect("text length");
        if occurrence != 0
            && index
                != if occurrence < 0 {
                    n + occurrence
                } else {
                    occurrence - 1
                }
        {
            continue;
        }
        out.append(s.slice(last, caps[0].unwrap()))?;
        last = caps[1].unwrap();
        let mut chars = replacement.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '$' && chars.peek().is_some_and(char::is_ascii_digit) {
                let mut group = 0usize;
                while let Some(d) = chars.peek().and_then(|d| d.to_digit(10)) {
                    group = group.saturating_mul(10).saturating_add(d as usize);
                    chars.next();
                }
                if group < caps.len() / 2 {
                    out.append(capture(s, caps, group))?;
                }
            } else {
                if c == '$' && chars.peek() == Some(&'$') {
                    chars.next();
                }
                out.append(c.encode_utf8(&mut [0; 4]))?;
            }
        }
    }
    out.append(s.slice(last, s.chars.len()))?;
    Ok(Operand::Value(Value::Text(out.value.into())))
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Test,
    Extract,
    Replace,
}
fn regex(c: &Call, mode: Mode) -> Result<Operand> {
    let text = c.text(0)?;
    let pattern = c.text(1)?;
    let sensitivity = c.num_or(
        match mode {
            Mode::Test => 2,
            Mode::Extract => 3,
            Mode::Replace => 4,
        },
        0.0,
    )?;
    if !matches!(sensitivity, 0.0 | 1.0) {
        return Err(Code::Value);
    }
    let mut parser = Parser {
        flags: Flags {
            insensitive: matches!(sensitivity, 1.0),
            ..Flags::default()
        },
        names: HashMap::new(),
        chars: pattern.chars().collect(),
        i: 0,
        groups: 0,
    };
    let expression = parser.alternatives(0)?;
    if parser.peek().is_some() {
        return Err(Code::Value);
    }
    let mut program = Program {
        code: vec![Inst::Match],
        groups: parser.groups,
    };
    let entry = program.options(&expression, 0)?;
    let s = Subject::new(&text);
    let extract = if mode == Mode::Extract {
        c.num_or(2, 0.0)?
    } else {
        0.0
    };
    if !matches!(extract, 0.0 | 1.0 | 2.0) {
        return Err(Code::Value);
    }
    let matches = program.matches(entry, &s, mode != Mode::Replace && !matches!(extract, 1.0))?;
    if mode == Mode::Test {
        return Ok(Operand::Value(Value::Bool(!matches.is_empty())));
    }
    if mode == Mode::Replace {
        return replace(&s, &matches, &c.text(2)?, c.num_or(3, 0.0)?.trunc() as i64);
    }
    let first = matches.first().ok_or(Code::NotAvailable)?;
    let val = |caps: &Captures, i| Value::Text(capture(&s, caps, i).into());
    match extract {
        1.0 => Ok(array(Array::new(
            matches.len(),
            1,
            matches.iter().map(|caps| val(caps, 0)).collect(),
        )?)),
        2.0 if program.groups > 0 => Ok(array(Array::new(
            1,
            program.groups,
            (1..=program.groups).map(|i| val(first, i)).collect(),
        )?)),
        _ => Ok(Operand::Value(val(first, 0))),
    }
}
pub(super) fn regextest(c: &mut Call) -> Result<Operand> {
    regex(c, Mode::Test)
}
pub(super) fn regexextract(c: &mut Call) -> Result<Operand> {
    regex(c, Mode::Extract)
}
pub(super) fn regexreplace(c: &mut Call) -> Result<Operand> {
    regex(c, Mode::Replace)
}
