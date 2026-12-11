//! Criteria, as `COUNTIF` and the other conditional functions take them: a value, or a text
//! such as `">5"`, `"<>done"` or `"a*"` (with `*`, `?` and `~` as wildcards).

use std::rc::Rc;

use crate::{CellRef, FormulaError as Code, Value};

use super::super::engine::{Book, Cells, LookupKey};
use super::super::eval::{Array, Result, numeric_text};
use super::Grid;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Op {
    Equal,
    NotEqual,
    Less,
    Greater,
    LessEqual,
    GreaterEqual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WildToken {
    Char(char),
    One,
    Any,
}

#[derive(Debug, Clone)]
enum Target {
    Number(f64),
    Bool(bool),
    /// Lowercase text with no unescaped wildcards.
    ExactText(String),
    /// Pre-compiled wildcard pattern (lowercase) plus raw lowercased text for ordering ops.
    WildText {
        raw: String,
        tokens: Vec<WildToken>,
    },
    /// `"="`: only empty cells.
    Blank,
}

#[derive(Debug, Clone)]
pub(super) struct Criterion {
    op: Op,
    target: Target,
}

fn compile_wildcard(pattern: &str) -> Vec<WildToken> {
    let mut tokens = Vec::with_capacity(pattern.len());
    let mut chars = pattern.chars();
    while let Some(c) = chars.next() {
        tokens.push(match c {
            '~' => match chars.next() {
                Some(next) => WildToken::Char(next),
                None => WildToken::Char('~'),
            },
            '*' => WildToken::Any,
            '?' => WildToken::One,
            c => WildToken::Char(c),
        });
    }
    tokens
}

impl Criterion {
    pub(super) fn new(value: &Value, year: i32) -> Self {
        let equal = |target| Self {
            op: Op::Equal,
            target,
        };
        let text = match value {
            Value::Number(n) => return equal(Target::Number(*n)),
            Value::Bool(b) => return equal(Target::Bool(*b)),
            Value::Empty | Value::Error(_) => return equal(Target::ExactText(String::new())),
            Value::Text(text) => text,
        };
        let (op, rest) = [
            ("<=", Op::LessEqual),
            (">=", Op::GreaterEqual),
            ("<>", Op::NotEqual),
            ("<", Op::Less),
            (">", Op::Greater),
            ("=", Op::Equal),
        ]
        .into_iter()
        .find_map(|(prefix, op)| text.strip_prefix(prefix).map(|rest| (Some(op), rest)))
        .unwrap_or((None, text));
        let target = if rest.is_empty() {
            if op.is_some() {
                Target::Blank
            } else {
                Target::ExactText(String::new())
            }
        } else if let Ok(n) = numeric_text(rest, year) {
            Target::Number(n)
        } else if rest.eq_ignore_ascii_case("true") {
            Target::Bool(true)
        } else if rest.eq_ignore_ascii_case("false") {
            Target::Bool(false)
        } else {
            let lower = rest.to_lowercase();
            if has_wildcards(&lower) {
                let tokens = compile_wildcard(&lower);
                Target::WildText { raw: lower, tokens }
            } else {
                Target::ExactText(lower)
            }
        };
        Self {
            op: op.unwrap_or(Op::Equal),
            target,
        }
    }

    pub(super) fn matches(&self, value: &Value) -> bool {
        if self.op == Op::NotEqual {
            !self.matches_op(Op::Equal, value)
        } else {
            self.matches_op(self.op, value)
        }
    }

    /// If this criterion is an exact equality (`=`) or inequality (`<>`) against a scalar or
    /// non-wildcard text, returns `(key, negated)` for O(1) indexed `COUNTIF`/`SUMIF`.
    pub(super) fn exact_key(&self) -> Option<(LookupKey, bool)> {
        let negated = match self.op {
            Op::Equal => false,
            Op::NotEqual => true,
            _ => return None,
        };
        let key = match &self.target {
            Target::Number(n) => LookupKey::from_value(&Value::Number(*n))?,
            Target::Bool(b) => LookupKey::Bool(*b),
            Target::ExactText(lower) => LookupKey::from_lower_text(lower),
            Target::WildText { .. } | Target::Blank => return None,
        };
        Some((key, negated))
    }

    fn matches_op(&self, op: Op, value: &Value) -> bool {
        use std::cmp::Ordering;
        let order = match (&self.target, value) {
            (Target::Blank, value) => return matches!(value, Value::Empty),
            (Target::ExactText(pattern), Value::Empty) if op == Op::Equal => {
                return pattern.is_empty();
            }
            (Target::WildText { raw, .. }, Value::Empty) if op == Op::Equal => {
                return raw.is_empty();
            }
            (Target::ExactText(pattern), Value::Text(text)) if op == Op::Equal => {
                return if pattern.is_ascii() && text.is_ascii() {
                    pattern.eq_ignore_ascii_case(text)
                } else {
                    pattern.as_str() == text.to_lowercase()
                };
            }
            (Target::WildText { tokens, .. }, Value::Text(text)) if op == Op::Equal => {
                return wildcard_match_tokens(tokens, &text.to_lowercase());
            }
            (Target::Number(n), Value::Number(m)) => m.partial_cmp(n),
            (Target::Bool(b), Value::Bool(c)) => Some(c.cmp(b)),
            (Target::ExactText(t) | Target::WildText { raw: t, .. }, Value::Text(text)) => {
                Some(text.to_lowercase().as_str().cmp(t))
            }
            _ => None,
        };
        order.is_some_and(|order| match op {
            Op::Equal => order == Ordering::Equal,
            Op::Less => order == Ordering::Less,
            Op::Greater => order == Ordering::Greater,
            Op::LessEqual => order != Ordering::Greater,
            Op::GreaterEqual => order != Ordering::Less,
            Op::NotEqual => unreachable!("handled in matches"),
        })
    }
}

/// Whether a text has wildcards in it.
pub(super) fn has_wildcards(pattern: &str) -> bool {
    pattern.contains(['*', '?', '~'])
}

/// Whether `text` matches `pattern`, where `*` is any run of characters, `?` any one, and `~`
/// makes the next character itself. Both are compared as given: lowercase them to ignore case.
pub(super) fn wildcard_match(pattern: &str, text: &str) -> bool {
    let tokens = compile_wildcard(pattern);
    wildcard_match_tokens(&tokens, text)
}

fn wildcard_match_tokens(tokens: &[WildToken], text: &str) -> bool {
    let text: Vec<char> = text.chars().collect();
    // Greedy matching that backtracks to the last `*`: linear in practice, never exponential.
    let (mut p, mut t) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        match tokens.get(p) {
            Some(WildToken::Any) => {
                star = Some((p, t));
                p += 1;
            }
            Some(WildToken::One) => {
                p += 1;
                t += 1;
            }
            Some(WildToken::Char(c)) if *c == text[t] => {
                p += 1;
                t += 1;
            }
            _ => match star {
                Some((sp, st)) => {
                    p = sp + 1;
                    t = st + 1;
                    star = Some((sp, st + 1));
                }
                None => return false,
            },
        }
    }
    tokens[p..].iter().all(|token| *token == WildToken::Any)
}

/// Zero-copy cursor over a `Grid`'s non-empty cells in row-major order.
enum GridCursor {
    Range {
        cells: Cells,
        first: CellRef,
        head: usize,
    },
    Array {
        array: Rc<Array>,
        head: usize,
    },
    Single {
        value: Option<Value>,
    },
}

impl GridCursor {
    fn new(grid: &Grid, book: &Book) -> Self {
        match grid {
            Grid::Range(area) => Self::Range {
                cells: book.cells_in(*area),
                first: area.first,
                head: 0,
            },
            Grid::Array(array) => {
                let mut cursor = Self::Array {
                    array: Rc::clone(array),
                    head: 0,
                };
                cursor.skip_empty_array();
                cursor
            }
            Grid::Value(Value::Empty) | Grid::Cell(Value::Empty) => Self::Single { value: None },
            Grid::Value(value) | Grid::Cell(value) => Self::Single {
                value: Some(value.clone()),
            },
        }
    }

    fn skip_empty_array(&mut self) {
        if let Self::Array { array, head } = self {
            while *head < array.values.len() && matches!(array.values[*head], Value::Empty) {
                *head += 1;
            }
        }
    }

    fn peek_pos(&self) -> Option<(usize, usize)> {
        match self {
            Self::Range { cells, first, head } => cells
                .get(*head)
                .map(|(at, _)| ((at.row - first.row) as usize, (at.col - first.col) as usize)),
            Self::Array { array, head } => {
                (*head < array.values.len()).then(|| (*head / array.cols, *head % array.cols))
            }
            Self::Single { value } => value.is_some().then_some((0, 0)),
        }
    }

    fn peek_at<'a>(&'a self, at: (usize, usize), empty: &'a Value) -> (&'a Value, bool) {
        match self {
            Self::Range { cells, first, head } => match cells.get(*head) {
                Some((pos, value))
                    if (
                        (pos.row - first.row) as usize,
                        (pos.col - first.col) as usize,
                    ) == at =>
                {
                    (value, true)
                }
                _ => (empty, false),
            },
            Self::Array { array, head } => {
                if *head < array.values.len() && (*head / array.cols, *head % array.cols) == at {
                    (&array.values[*head], true)
                } else {
                    (empty, false)
                }
            }
            Self::Single { value } => match value {
                Some(v) if at == (0, 0) => (v, true),
                _ => (empty, false),
            },
        }
    }

    fn advance(&mut self) {
        match self {
            Self::Range { head, .. } => *head += 1,
            Self::Array { head, .. } => {
                *head += 1;
                self.skip_empty_array();
            }
            Self::Single { value } => *value = None,
        }
    }
}

/// Where in ranges of one shape every criterion holds.
pub(super) struct Matches {
    /// The other range's values there, row by row, empty ones left out.
    pub(super) values: Vec<Value>,
    /// How many positions match, empty ones included.
    pub(super) count: usize,
}

/// The positions where each range's value meets its criterion, with the values there of
/// `extra`, a range of the same shape. Only cells with values are visited: positions where
/// every range is empty are counted together.
pub(super) fn matching(
    book: &Book,
    pairs: &[(Grid, Criterion)],
    extra: Option<&Grid>,
) -> Result<Matches> {
    let (rows, cols) = (pairs[0].0.rows(), pairs[0].0.cols());
    if pairs
        .iter()
        .any(|(g, _)| g.rows() != rows || g.cols() != cols)
        || extra.is_some_and(|g| g.rows() != rows || g.cols() != cols)
    {
        return Err(Code::Value);
    }
    let mut cursors: Vec<GridCursor> = pairs
        .iter()
        .map(|(grid, _)| GridCursor::new(grid, book))
        .collect();
    if let Some(grid) = extra {
        cursors.push(GridCursor::new(grid, book));
    }
    // Each cursor is row by row: merge them without cloning the cached cell slices.
    let (mut visited, mut count) = (0, 0);
    let mut values = Vec::new();
    let empty = Value::Empty;
    loop {
        let next = cursors.iter().filter_map(GridCursor::peek_pos).min();
        let Some(at) = next else {
            break;
        };
        visited += 1;
        let mut holds = true;
        let mut wanted = None;
        for (i, cursor) in cursors.iter_mut().enumerate() {
            let (value, hit) = cursor.peek_at(at, &empty);
            match pairs.get(i) {
                Some((_, criterion)) => holds &= criterion.matches(value),
                None if !matches!(value, Value::Empty) => wanted = Some(value.clone()),
                None => {}
            }
            if hit {
                cursor.advance();
            }
        }
        if holds {
            count += 1;
            values.extend(wanted);
        }
    }
    if pairs.iter().all(|(_, c)| c.matches(&Value::Empty)) {
        count += rows.saturating_mul(cols) - visited;
    }
    Ok(Matches { values, count })
}
