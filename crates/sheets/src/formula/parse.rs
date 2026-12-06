//! A1 syntax and operator precedence. Parsing uses a stack of groups instead of the call stack.

use std::ops::Range;

use crate::{CellRef, FormulaError, MAX_COLS, MAX_ROWS, Value};

use super::{Area, Binary, Expr, Formula, Function, Node, TableRef, Unary, name_char};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Number,
    /// A table reference with brackets, such as `Table1[Column]`.
    Structured,
    /// A bracketed name in the declaration of a LAMBDA.
    OptionalParameter,
    /// An error value written as a literal, such as `#REF!`.
    Error,
    Word,
    SheetName,
    QuotedSheet,
    /// A document's anchor (`'Q3 report'#Revenue summary`): a data link (LINK-SHEET-002).
    Link,
    Text,
    Open,
    Close,
    OpenBrace,
    CloseBrace,
    Comma,
    Semicolon,
    Bang,
    Colon,
    Plus,
    Minus,
    Percent,
    Power,
    Star,
    Slash,
    Ampersand,
    Equal,
    NotEqual,
    Less,
    Greater,
    LessEqual,
    GreaterEqual,
}

pub(super) struct Token {
    pub(super) kind: Kind,
    pub(super) span: Range<usize>,
}

/// The error values as they are written, which a formula may also hold as literals: a
/// reference to deleted cells is rewritten as `#REF!`.
const ERROR_LITERALS: [(&str, FormulaError); 10] = [
    ("#ERROR!", FormulaError::Value),
    ("#NULL!", FormulaError::Null),
    ("#SPILL!", FormulaError::Spill),
    ("#CALC!", FormulaError::Calc),
    ("#DIV/0!", FormulaError::DivideByZero),
    ("#VALUE!", FormulaError::Value),
    ("#REF!", FormulaError::Reference),
    ("#NAME?", FormulaError::Name),
    ("#N/A", FormulaError::NotAvailable),
    ("#NUM!", FormulaError::Number),
];

fn error_literal(text: &str) -> Option<(FormulaError, usize)> {
    ERROR_LITERALS.iter().find_map(|&(written, code)| {
        text.get(..written.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(written))
            .then_some((code, written.len()))
    })
}

fn word_char(c: char) -> bool {
    name_char(c) || c == '$' || c == '.'
}

pub(super) fn quoted_len(text: &str, quote: char) -> Option<usize> {
    let mut end = 1;
    loop {
        end += text[end..].find(quote)? + 1;
        if !text[end..].starts_with(quote) {
            return Some(end);
        }
        end += 1;
    }
}

fn digits(text: &str) -> usize {
    text.bytes().take_while(u8::is_ascii_digit).count()
}

fn number_len(text: &str) -> usize {
    let mut end = digits(text);
    if text[end..].starts_with('.') {
        end += 1 + digits(&text[end + 1..]);
    }
    if let Some(exponent) = text[end..].strip_prefix(['e', 'E']) {
        let unsigned = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
        let count = digits(unsigned);
        if count != 0 {
            end += 1 + exponent.len() - unsigned.len() + count;
        }
    }
    end
}

fn token_at(text: &str) -> Option<(Kind, usize)> {
    use Kind as K;
    for (op, kind) in [
        ("<>", K::NotEqual),
        ("<=", K::LessEqual),
        (">=", K::GreaterEqual),
    ] {
        if text.starts_with(op) {
            return Some((kind, op.len()));
        }
    }
    let first = text.chars().next()?;
    if first == '#' {
        return error_literal(text).map(|(_, len)| (K::Error, len));
    }
    if matches!(first, '\'' | '"') {
        let len = quoted_len(text, first)?;
        if first == '\''
            && let Some(anchor) = text[len..]
                .strip_prefix('#')
                .and_then(super::links::anchor_len)
        {
            return Some((K::Link, len + 1 + anchor));
        }
        let kind = if first == '\'' {
            K::QuotedSheet
        } else {
            K::Text
        };
        return Some((kind, len));
    }
    // A sheet name can start with a digit or look like an address or boolean.
    if name_char(first) {
        let end = text.find(|c| !name_char(c)).unwrap_or(text.len());
        if let Some(anchor) = text[end..]
            .strip_prefix('#')
            .and_then(super::links::anchor_len)
        {
            return Some((K::Link, end + 1 + anchor));
        }
        if text[end..].trim_start().starts_with('!') {
            return Some((K::SheetName, end));
        }
    }
    if first.is_ascii_digit() || first == '.' && digits(&text[1..]) != 0 {
        return Some((K::Number, number_len(text)));
    }
    // `[@Column]`: a reference to the table the formula is in.
    if first == '[' {
        return Some((K::Structured, super::structured::bracket_len(text)?));
    }
    // `\\Name`: a defined name may start with a backslash, as Excel's may.
    if first == '\\' && text[1..].starts_with(name_char) {
        let end = 1 + text[1..].find(|c| !word_char(c)).unwrap_or(text.len() - 1);
        return Some((K::Word, end));
    }
    if word_char(first) {
        let end = text.find(|c| !word_char(c)).unwrap_or(text.len());
        if text[end..].starts_with('[') {
            return Some((
                K::Structured,
                end + super::structured::bracket_len(&text[end..])?,
            ));
        }
        return Some((K::Word, end));
    }
    let kind = match first {
        '(' => K::Open,
        ')' => K::Close,
        '{' => K::OpenBrace,
        '}' => K::CloseBrace,
        ',' => K::Comma,
        ';' => K::Semicolon,
        '!' => K::Bang,
        ':' => K::Colon,
        '+' => K::Plus,
        '-' => K::Minus,
        '%' => K::Percent,
        '^' => K::Power,
        '*' => K::Star,
        '/' => K::Slash,
        '&' => K::Ampersand,
        '=' => K::Equal,
        '<' => K::Less,
        '>' => K::Greater,
        _ => return None,
    };
    Some((kind, 1))
}

pub(super) fn tokenize(input: &str) -> Option<Vec<Token>> {
    let mut tokens = Vec::new();
    let mut rest = &input[1..]; // The caller has already matched the leading '='.
    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            if input.as_bytes().contains(&b'[') {
                mark_optional_parameters(input, &mut tokens);
            }
            return Some(tokens);
        }
        let start = input.len() - rest.len();
        let (kind, len) = token_at(rest)?;
        tokens.push(Token {
            kind,
            span: start..start + len,
        });
        rest = &rest[len..];
    }
}

// Mark the bracketed declarations for both the parser and the formula rewriters. A bracketed
// expression in the body still belongs to its worksheet table.
fn mark_optional_parameters(input: &str, tokens: &mut [Token]) {
    for start in 0..tokens.len().saturating_sub(2) {
        let function = &tokens[start];
        if function.kind != Kind::Word
            || tokens[start + 1].kind != Kind::Open
            || !input[function.span.clone()].eq_ignore_ascii_case("LAMBDA")
        {
            continue;
        }
        let mut parameter = start + 2;
        while tokens
            .get(parameter + 1)
            .is_some_and(|t| t.kind == Kind::Comma)
        {
            let token = &mut tokens[parameter];
            match token.kind {
                Kind::Word => {}
                Kind::Structured if input[token.span.clone()].starts_with('[') => {
                    token.kind = Kind::OptionalParameter;
                }
                _ => break,
            }
            parameter += 2;
        }
    }
}

#[derive(Clone, Copy)]
enum Operator {
    Unary(Unary),
    Binary(Binary, u8),
}

impl Operator {
    fn priority(self) -> u8 {
        match self {
            Self::Unary(_) => 7,
            Self::Binary(_, priority) => priority,
        }
    }
}

impl Kind {
    fn binary(self) -> Option<Operator> {
        use Binary as B;
        let (op, priority) = match self {
            Self::Power => (B::Power, 6),
            Self::Star => (B::Multiply, 5),
            Self::Slash => (B::Divide, 5),
            Self::Plus => (B::Add, 4),
            Self::Minus => (B::Subtract, 4),
            Self::Ampersand => (B::Join, 3),
            Self::Equal => (B::Equal, 2),
            Self::NotEqual => (B::NotEqual, 2),
            Self::Less => (B::Less, 2),
            Self::Greater => (B::Greater, 2),
            Self::LessEqual => (B::LessEqual, 2),
            Self::GreaterEqual => (B::GreaterEqual, 2),
            _ => return None,
        };
        Some(Operator::Binary(op, priority))
    }
}

#[derive(Clone, Copy)]
enum Group {
    Root,
    Parentheses,
    Call(Function),
    Invoke(Node),
    Array,
}

struct Level {
    group: Group,
    args: Vec<Node>,
    /// An array literal's finished rows; its current row is `args`.
    rows: Vec<Vec<Node>>,
    terms: Vec<Node>,
    operators: Vec<Operator>,
    needs_term: bool,
}

impl Level {
    fn new(group: Group) -> Self {
        Self {
            group,
            args: Vec::new(),
            rows: Vec::new(),
            terms: Vec::new(),
            operators: Vec::new(),
            needs_term: true,
        }
    }

    fn push(&mut self, node: Node) {
        self.terms.push(node);
        self.needs_term = false;
    }

    fn reduce(&mut self, priority: u8, formula: &mut Formula) -> Option<()> {
        while self
            .operators
            .last()
            .is_some_and(|op| op.priority() >= priority)
        {
            let right = self.terms.pop()?;
            let node = match self.operators.pop()? {
                Operator::Unary(op) => Expr::Unary(op, right),
                Operator::Binary(op, _) => Expr::Binary(op, self.terms.pop()?, right),
            };
            self.push(formula.push(node));
        }
        Some(())
    }

    fn expression(&mut self, formula: &mut Formula) -> Option<Node> {
        let last = self.finish(formula)?;
        if self.args.is_empty() {
            return Some(last);
        }
        self.args.push(last);
        Some(formula.push(Expr::Union(std::mem::take(&mut self.args))))
    }

    fn finish(&mut self, formula: &mut Formula) -> Option<Node> {
        if self.needs_term {
            return None;
        }
        self.reduce(0, formula)?;
        self.needs_term = true;
        self.terms.pop()
    }
}

/// A range endpoint as written, before checking the grid limits. Saturating arithmetic makes
/// even an address too large for an integer a reference error, not a syntax error.
#[derive(Clone, Copy)]
enum End {
    Cell(u32, u32),
    Row(u32),
    Column(u32),
}

impl End {
    fn parse(text: &str) -> Option<Self> {
        let text = text.strip_prefix('$').unwrap_or(text);
        let split = text.bytes().take_while(u8::is_ascii_alphabetic).count();
        let (letters, tail) = text.split_at(split);
        let row = if letters.is_empty() {
            tail
        } else {
            tail.strip_prefix('$').unwrap_or(tail)
        };
        if !row.is_empty() && digits(row) == row.len() {
            let row = row.parse().unwrap_or(u32::MAX);
            if letters.is_empty() {
                return Some(Self::Row(row));
            }
            return Some(Self::Cell(row, col_number(letters)));
        }
        if !letters.is_empty() && tail.is_empty() {
            return Some(Self::Column(col_number(letters)));
        }
        None
    }

    fn position(self, edge_row: u32, edge_col: u32) -> (u32, u32) {
        match self {
            Self::Cell(row, col) => (row, col),
            Self::Row(row) => (row, edge_col),
            Self::Column(col) => (edge_row, col),
        }
    }

    fn reference_to(self, other: Self, sheet: Option<usize>) -> Option<Expr> {
        if matches!(
            (self, other),
            (Self::Row(_), Self::Column(_)) | (Self::Column(_), Self::Row(_))
        ) {
            return None;
        }
        // An omitted coordinate reaches that edge of the sheet (e.g. A2:A ends at the last row).
        let (row1, col1) = self.position(1, 1);
        let (row2, col2) = other.position(MAX_ROWS, MAX_COLS);
        let (top, bottom) = (row1.min(row2), row1.max(row2));
        let (left, right) = (col1.min(col2), col1.max(col2));
        let area = sheet
            .filter(|_| top != 0 && bottom <= MAX_ROWS && left != 0 && right <= MAX_COLS)
            .map(|sheet| Area {
                sheet,
                first: CellRef {
                    row: top - 1,
                    col: left - 1,
                },
                last: CellRef {
                    row: bottom - 1,
                    col: right - 1,
                },
            });
        Some(Expr::Reference(area))
    }
}

fn col_number(letters: &str) -> u32 {
    letters.bytes().fold(0u32, |n, c| {
        n.saturating_mul(26)
            .saturating_add(u32::from(c.to_ascii_uppercase() - b'A' + 1))
    })
}

struct Parser<'a, F> {
    input: &'a str,
    tokens: std::vec::IntoIter<Token>,
    local_sheet: usize,
    resolve: F,
    formula: Formula,
}

impl<F: Fn(&str) -> Option<usize>> Parser<'_, F> {
    fn next_is(&self, kind: Kind) -> bool {
        self.tokens
            .as_slice()
            .first()
            .is_some_and(|token| token.kind == kind)
    }

    fn close_group(&mut self, mut closed: Level) -> Option<Node> {
        Some(match closed.group {
            Group::Root | Group::Array => return None,
            Group::Parentheses => closed.expression(&mut self.formula)?,
            Group::Call(_) | Group::Invoke(_) => {
                if !closed.needs_term {
                    let arg = closed.finish(&mut self.formula)?;
                    closed.args.push(arg);
                } else if !closed.operators.is_empty() {
                    return None;
                } else if !closed.args.is_empty() {
                    // An argument left out after a comma (`IF(A1,,1)`) is empty.
                    let empty = self.formula.push(Expr::Literal(Value::Empty));
                    closed.args.push(empty);
                }
                match closed.group {
                    Group::Call(function) => {
                        self.formula.bind_locals(function, &closed.args);
                        self.formula.push(Expr::Call(function, closed.args))
                    }
                    Group::Invoke(callee) => self.formula.push(Expr::Invoke(callee, closed.args)),
                    _ => unreachable!(),
                }
            }
        })
    }

    fn parse(mut self) -> Option<Formula> {
        let mut levels = vec![Level::new(Group::Root)];
        while let Some(token) = self.tokens.next() {
            let level = levels.last_mut()?;
            match token.kind {
                Kind::Close => {
                    let node = self.close_group(levels.pop()?)?;
                    levels.last_mut()?.push(node);
                }
                Kind::CloseBrace => {
                    let mut closed = levels.pop()?;
                    if !matches!(closed.group, Group::Array) {
                        return None;
                    }
                    let item = closed.finish(&mut self.formula)?;
                    closed.args.push(item);
                    closed.rows.push(closed.args);
                    let node = self.formula.push(Expr::Array(closed.rows));
                    levels.last_mut()?.push(node);
                }
                Kind::Comma
                    if matches!(level.group, Group::Call(_) | Group::Invoke(_))
                        && level.needs_term
                        && level.operators.is_empty() =>
                {
                    let empty = self.formula.push(Expr::Literal(Value::Empty));
                    level.args.push(empty);
                }
                Kind::Comma => {
                    let arg = level.finish(&mut self.formula)?;
                    level.args.push(arg);
                }
                Kind::Semicolon if matches!(level.group, Group::Array) => {
                    let item = level.finish(&mut self.formula)?;
                    level.args.push(item);
                    let row = std::mem::take(&mut level.args);
                    level.rows.push(row);
                }
                Kind::OpenBrace if level.needs_term => levels.push(Level::new(Group::Array)),
                Kind::Open if level.needs_term => levels.push(Level::new(Group::Parentheses)),
                Kind::Open => {
                    let callee = level.terms.pop()?;
                    if !matches!(
                        self.formula.nodes[callee],
                        Expr::Call(..) | Expr::Invoke(..) | Expr::Table(_)
                    ) {
                        return None;
                    }
                    levels.push(Level::new(Group::Invoke(callee)));
                }
                Kind::Word if level.needs_term && self.next_is(Kind::Open) => {
                    self.tokens.next();
                    let name = &self.input[token.span];
                    if !name.chars().all(|c| name_char(c) || c == '.') {
                        return None;
                    }
                    let function = Function::named(name);
                    let group = if function == Function::UNKNOWN {
                        Group::Invoke(
                            self.formula
                                .push(Expr::Table(Box::new(TableRef::bare(name)))),
                        )
                    } else {
                        Group::Call(function)
                    };
                    levels.push(Level::new(group));
                }
                Kind::Plus | Kind::Minus if level.needs_term => {
                    let op = if token.kind == Kind::Minus {
                        Unary::Negate
                    } else {
                        Unary::Positive
                    };
                    level.operators.push(Operator::Unary(op));
                }
                _ if level.needs_term => {
                    let term = self.term(token)?;
                    level.push(self.formula.push(term));
                }
                Kind::Percent => {
                    level.reduce(7, &mut self.formula)?;
                    let node = Expr::Unary(Unary::Percent, level.terms.pop()?);
                    level.push(self.formula.push(node));
                }
                _ => {
                    let op = token.kind.binary()?;
                    level.reduce(op.priority(), &mut self.formula)?;
                    level.operators.push(op);
                    level.needs_term = true;
                }
            }
        }
        if levels.len() != 1 {
            return None;
        }
        self.formula.root = levels.pop()?.expression(&mut self.formula)?;
        Some(self.formula)
    }

    fn term(&mut self, token: Token) -> Option<Expr> {
        let text = &self.input[token.span.clone()];
        match token.kind {
            Kind::SheetName | Kind::QuotedSheet => self.qualified(token),
            Kind::Number | Kind::Word if self.next_is(Kind::Colon) => {
                self.range(End::parse(text)?, Some(self.local_sheet))
            }
            Kind::Number => {
                let number: f64 = text.parse().ok()?;
                let value = if number.is_finite() {
                    Value::Number(number)
                } else {
                    Value::Error(FormulaError::Number)
                };
                Some(Expr::Literal(value))
            }
            Kind::Structured => TableRef::parse(text).map(|t| Expr::Table(Box::new(t))),
            Kind::OptionalParameter => {
                let name = text[1..text.len() - 1].trim();
                let valid = if let Some(rest) = name.strip_prefix('\\') {
                    !rest.is_empty() && rest.chars().all(name_char)
                } else {
                    name.starts_with(|c: char| c.is_alphabetic() || c == '_')
                        && name.chars().all(name_char)
                        && !matches!(End::parse(name), Some(End::Cell(..)))
                        && !name.eq_ignore_ascii_case("true")
                        && !name.eq_ignore_ascii_case("false")
                };
                Some(if valid {
                    Expr::Local {
                        name: name.to_ascii_lowercase(),
                        optional: true,
                    }
                } else {
                    Expr::Invalid
                })
            }
            Kind::Error => error_literal(text).map(|(code, _)| Expr::Literal(Value::Error(code))),
            Kind::Link => super::links::link_parts(text).map(|key| Expr::Link(Box::new(key))),
            Kind::Text => Some(Expr::Literal(Value::Text(
                text[1..text.len() - 1].replace("\"\"", "\""),
            ))),
            Kind::Word if text.eq_ignore_ascii_case("true") => {
                Some(Expr::Literal(Value::Bool(true)))
            }
            Kind::Word if text.eq_ignore_ascii_case("false") => {
                Some(Expr::Literal(Value::Bool(false)))
            }
            Kind::Word => {
                if let Some(end @ End::Cell(..)) = End::parse(text) {
                    end.reference_to(end, Some(self.local_sheet))
                } else if text.contains('$') {
                    None
                } else {
                    // A name that is not a cell: a table's, or `#NAME?` when worked out.
                    Some(Expr::Table(Box::new(TableRef::bare(text))))
                }
            }
            _ => None,
        }
    }

    fn qualified(&mut self, token: Token) -> Option<Expr> {
        if self.tokens.next()?.kind != Kind::Bang {
            return None;
        }
        let text = &self.input[token.span.clone()];
        let name = if token.kind == Kind::QuotedSheet {
            text[1..text.len() - 1].replace("''", "'")
        } else {
            text.to_owned()
        }
        .to_lowercase();
        let sheet = (self.resolve)(&name);
        self.formula.names.push((token.span, name));
        if let Some(name) = self.qualified_name() {
            return Some(match sheet {
                Some(sheet) => Expr::Table(Box::new(TableRef::qualified_name(name, sheet))),
                None => Expr::Literal(Value::Error(FormulaError::Reference)),
            });
        }
        let first = self.endpoint()?;
        if self.next_is(Kind::Colon) {
            self.range(first, sheet)
        } else if matches!(first, End::Cell(..)) {
            first.reference_to(first, sheet)
        } else {
            None
        }
    }

    /// After `Sheet!`, a name that is not an address nor a range's start: a defined name.
    fn qualified_name(&mut self) -> Option<&str> {
        let [token, rest @ ..] = self.tokens.as_slice() else {
            return None;
        };
        let text = &self.input[token.span.clone()];
        if token.kind != Kind::Word
            || rest.first().is_some_and(|next| next.kind == Kind::Colon)
            || matches!(End::parse(text), Some(End::Cell(..)))
            || text.contains('$')
        {
            return None;
        }
        let span = token.span.clone();
        self.tokens.next();
        Some(&self.input[span])
    }

    fn endpoint(&mut self) -> Option<End> {
        let token = self.tokens.next()?;
        matches!(token.kind, Kind::Word | Kind::Number).then_some(())?;
        End::parse(&self.input[token.span])
    }

    fn range(&mut self, first: End, sheet: Option<usize>) -> Option<Expr> {
        self.tokens.next(); // ':'
        first.reference_to(self.endpoint()?, sheet)
    }
}

impl Formula {
    fn push(&mut self, expr: Expr) -> Node {
        let node = self.nodes.len();
        self.nodes.push(expr);
        node
    }

    pub(super) fn parse(
        input: &str,
        local_sheet: usize,
        resolve: impl Fn(&str) -> Option<usize>,
    ) -> Self {
        Self::try_parse(input, local_sheet, resolve).unwrap_or_else(|| Self {
            nodes: vec![Expr::Invalid],
            root: 0,
            names: Vec::new(),
        })
    }

    pub(super) fn try_parse(
        input: &str,
        local_sheet: usize,
        resolve: impl Fn(&str) -> Option<usize>,
    ) -> Option<Self> {
        tokenize(input).and_then(|tokens| {
            Parser {
                input,
                tokens: tokens.into_iter(),
                local_sheet,
                resolve,
                formula: Self {
                    nodes: Vec::new(),
                    root: 0,
                    names: Vec::new(),
                },
            }
            .parse()
        })
    }
}

// Mark local identifiers before workbook names are expanded. Parser nodes are
// emitted in postfix order, so each binding's visibility is a contiguous span.
impl Formula {
    fn bind_locals(&mut self, function: Function, args: &[Node]) {
        let stride = match function.name() {
            Some("LET") if args.len() >= 3 && args.len() % 2 == 1 => 2,
            Some("LAMBDA") if !args.is_empty() => 1,
            _ => return,
        };
        let end = *args.last().expect("has a body");
        let mut names = std::collections::HashSet::new();
        for i in (0..args.len() - 1).step_by(stride) {
            let declaration = args[i];
            let (name, optional) = match &self.nodes[declaration] {
                Expr::Table(reference) if reference.implicit && reference.sheet.is_none() => {
                    (reference.table.to_ascii_lowercase(), false)
                }
                Expr::Local {
                    name,
                    optional: true,
                } if stride == 1 => (name.clone(), true),
                _ => continue,
            };
            // R and C cannot name a range in the Name Manager, but a formula's own names can be
            // either (`LAMBDA(r,c,r*c)`, `LET(r,ROWS(A1:A9),…)`): bare, they are no reference.
            if stride == 1 && name.contains('.') {
                continue;
            }
            self.nodes[declaration] = Expr::Local {
                name: name.clone(),
                optional,
            };
            names.insert(name);
            let start = args[i + stride - 1] + 1;
            let stop = args
                .get(i + stride)
                .copied()
                .filter(|_| i + stride < args.len() - 1)
                .unwrap_or(end + 1);
            // LET's next initializer can see previous bindings.
            let stop = if stride == 2 && i + stride < args.len() - 1 {
                args[i + stride + 1] + 1
            } else {
                stop
            };
            for node in &mut self.nodes[start..stop] {
                if let Expr::Table(reference) = node
                    && reference.implicit
                    && reference.sheet.is_none()
                    && names.contains(&reference.table.to_ascii_lowercase())
                {
                    *node = Expr::Local {
                        name: reference.table.to_ascii_lowercase(),
                        optional: false,
                    };
                }
            }
        }
    }
}
