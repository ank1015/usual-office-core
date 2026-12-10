//! Number formats, as Google Sheets has them (en-US): how a cell's value shows by its format,
//! how a typed input is read (`$1,234.50`, `12%`, `1/2/2027`, `3:59 PM`), what the formula bar
//! shows, and the toolbar's decimal places.
//!
//! Dates are numbers of days, day 0 being 30 December 1899, with the time as the fraction.

mod date;
mod digits;
mod input;
mod pattern;
mod render;

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use serde::{Deserialize, Serialize};

pub(crate) use date::{date_of, months_after, serial};
pub use input::{Typed, read as read_typed};
use pattern::{DatePart, Pattern, Token, Unit};

use crate::{FormulaError, NumberFormat, NumberFormatKind, Value};

const MAX_PATTERN_CACHE: usize = 256;

thread_local! {
    static PATTERN_CACHE: RefCell<HashMap<String, Rc<Pattern>>> = RefCell::new(HashMap::new());
}

fn parsed_pattern(pattern: &str) -> Option<Rc<Pattern>> {
    PATTERN_CACHE.with(|cache| {
        if let Some(found) = cache.borrow().get(pattern) {
            return Some(Rc::clone(found));
        }
        let parsed = Rc::new(Pattern::parse(pattern).ok()?);
        let mut map = cache.borrow_mut();
        if map.len() >= MAX_PATTERN_CACHE {
            map.clear();
        }
        map.insert(pattern.to_owned(), Rc::clone(&parsed));
        Some(parsed)
    })
}

fn pattern_str(format: &NumberFormat) -> Option<&str> {
    if format.kind == NumberFormatKind::Automatic {
        return None;
    }
    format
        .pattern
        .as_deref()
        .or_else(|| default_pattern(format.kind))
}

/// What a cell shows: its text, the colour its format gives it (`[Red]`), if any, and its fill
/// (`*x`), if it has one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Shown {
    /// The fill's character is in it once.
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub fill: Option<Filled>,
}

/// A format's fill (`*x`, as accounting's `* ` between the `$` and the amount): the character
/// repeated to take up the cell's width, between the text before and after it. The grid draws
/// it; the text alone has the character once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Filled {
    pub before: String,
    pub repeat: String,
    pub after: String,
}

impl Shown {
    fn plain(text: String) -> Self {
        Self {
            text,
            color: None,
            fill: None,
        }
    }

    /// A text rendered by a pattern, its fill marked: the first fill is the one drawn, as in
    /// Sheets; any other is its character once.
    fn rendered(text: String, color: Option<&str>) -> Self {
        if !text.contains(render::FILL_MARK) {
            return Self {
                text,
                color: color.map(str::to_owned),
                fill: None,
            };
        }
        let fill = text
            .split_once(render::FILL_MARK)
            .and_then(|(before, rest)| {
                let mut chars = rest.chars();
                let repeat = chars.next()?;
                Some(Filled {
                    before: before.to_owned(),
                    repeat: repeat.into(),
                    after: chars.as_str().replace(render::FILL_MARK, ""),
                })
            });
        Self {
            text: text.replace(render::FILL_MARK, ""),
            color: color.map(str::to_owned),
            fill,
        }
    }
}

/// The pattern each kind stands for, as Sheets writes it. `None` for automatic, and for custom
/// (whose pattern is its own).
pub fn default_pattern(kind: NumberFormatKind) -> Option<&'static str> {
    use NumberFormatKind as K;
    Some(match kind {
        K::Automatic | K::Custom => return None,
        K::Number => "#,##0.00",
        K::Percent => "0.00%",
        K::Scientific => "0.00E+00",
        K::Accounting => r#"_("$"* #,##0.00_);_("$"* \(#,##0.00\);_("$"* "-"??_);_(@_)"#,
        K::Financial => "#,##0.00;(#,##0.00)",
        K::Currency => r##""$"#,##0.00"##,
        K::CurrencyRounded => r##""$"#,##0"##,
        K::Date => "M/d/yyyy",
        K::Time => "h:mm:ss AM/PM",
        K::DateTime => "M/d/yyyy H:mm:ss",
        K::Duration => "[h]:mm:ss",
        K::Text => "@",
    })
}

/// The pattern a format shows by: its own, or its kind's. `None` for automatic.
pub fn pattern_of(format: &NumberFormat) -> Option<String> {
    if format.kind == NumberFormatKind::Automatic {
        return None;
    }
    format
        .pattern
        .clone()
        .or_else(|| default_pattern(format.kind).map(str::to_owned))
}

/// Whether Sheets would take a custom pattern.
pub fn is_valid_pattern(pattern: &str) -> bool {
    !pattern.trim().is_empty() && Pattern::parse(pattern).is_ok()
}

/// What a value shows in a cell of this format.
pub fn display(value: &Value, format: Option<&NumberFormat>) -> Shown {
    match value {
        Value::Number(n) => format_number(*n, format),
        Value::Text(text) => match format.and_then(pattern_str).and_then(parsed_pattern) {
            Some(pattern) => {
                let (text, color) = render::text(&pattern, text);
                Shown::rendered(text, color)
            }
            None => Shown::plain(text.to_string()),
        },
        Value::Bool(b) => Shown::plain(if *b { "TRUE" } else { "FALSE" }.into()),
        Value::Empty => Shown::plain(String::new()),
        Value::Error(error) => Shown::plain(error_code(*error).into()),
    }
}

/// A number in a format, or in the automatic one. A pattern that cannot be read, or a date
/// outside years 1 to 9999, shows the number as the automatic format does.
pub fn format_number(n: f64, format: Option<&NumberFormat>) -> Shown {
    let shown = format
        .and_then(pattern_str)
        .and_then(parsed_pattern)
        .and_then(|pattern| render::number(&pattern, n));
    match shown {
        Some((text, color)) => Shown::rendered(text, color),
        None => Shown::plain(digits::general(n)),
    }
}

pub(crate) fn error_code(error: FormulaError) -> &'static str {
    match error {
        FormulaError::Null => "#NULL!",
        FormulaError::DivideByZero => "#DIV/0!",
        FormulaError::Value => "#VALUE!",
        FormulaError::Reference => "#REF!",
        FormulaError::Name => "#NAME?",
        FormulaError::NotAvailable => "#N/A",
        FormulaError::Number => "#NUM!",
        FormulaError::Spill => "#SPILL!",
        FormulaError::Calc => "#CALC!",
    }
}

/// What a format's numbers are, for whether typing keeps a cell's format: typing a date in a
/// cell formatted as a date keeps that date format; typing one in a cell of currency does not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Family {
    Number,
    Percent,
    Currency,
    Scientific,
    Moment,
}

fn family(format: &NumberFormat) -> Option<Family> {
    use NumberFormatKind as K;
    Some(match format.kind {
        K::Automatic | K::Text => return None,
        K::Number | K::Financial => Family::Number,
        K::Percent => Family::Percent,
        K::Scientific => Family::Scientific,
        K::Accounting | K::Currency | K::CurrencyRounded => Family::Currency,
        K::Date | K::Time | K::DateTime | K::Duration => Family::Moment,
        K::Custom => {
            let pattern = parsed_pattern(format.pattern.as_deref()?)?;
            let first = pattern.sections.first()?;
            if first.is_date() {
                Family::Moment
            } else if first.tokens.contains(&Token::Percent) {
                Family::Percent
            } else if first.tokens.iter().any(|t| matches!(t, Token::Exponent(_))) {
                Family::Scientific
            } else if first
                .tokens
                .iter()
                .any(|t| matches!(t, Token::Literal(s) if s.contains(['$', '€', '£', '¥'])))
            {
                Family::Currency
            } else {
                Family::Number
            }
        }
    })
}

/// How an input is kept, as a person types it into a cell of this format, and the format the
/// cell is then given, if it changes.
///
/// A number typed with more than digits (`$1,234.50`, `12%`, `1/2/2027`) is kept as the plain
/// number (`1234.5`, `0.12`, `46389`) and gives the cell its format, unless the cell's format is
/// already of the same family. In a cell of plain text, what would not be text is kept as text,
/// behind an apostrophe. A date typed without a year is in `this_year`.
pub(crate) fn entry(
    input: String,
    current: Option<&NumberFormat>,
    this_year: i32,
) -> (String, Option<NumberFormat>) {
    if input.trim().is_empty() {
        return (input, None);
    }
    if current.is_some_and(|f| f.kind == NumberFormatKind::Text) {
        let text = !input.starts_with(['\'', '='])
            && matches!(Value::parse(&input), Some(Value::Text(t)) if &*t == input.as_str())
            && read_typed(&input, this_year).is_none();
        return (if text { input } else { format!("'{input}") }, None);
    }
    if input.starts_with(['\'', '=']) {
        return (input, None);
    }
    let trimmed = input.trim();
    if input::is_plain_number(trimmed)
        && let Some(limited) = input::limit_precision(trimmed)
        && let Ok(number) = limited.parse::<f64>()
        && number.is_finite()
    {
        return (plain_number(number), None);
    }
    let Some(typed) = read_typed(&input, this_year) else {
        return (input, None);
    };
    let keep = current
        .and_then(family)
        .is_some_and(|f| Some(f) == family(&typed.format));
    (
        plain_number(typed.number),
        (!keep && typed.format.kind != NumberFormatKind::Automatic).then_some(typed.format),
    )
}

/// The formatted number a literal entry will show, if any, for measuring its column.
pub fn formatted_entry_display(
    input: &str,
    current: Option<&NumberFormat>,
    year: i32,
) -> Option<String> {
    let (input, new_format) = entry(input.to_owned(), current, year);
    let format = new_format.as_ref().or(current)?;
    if format.kind == NumberFormatKind::Automatic {
        return None;
    }
    let Value::Number(number) = Value::parse(&input)? else {
        return None;
    };
    Some(format_number(number, Some(format)).text)
}

/// A number written so that it reads back the same, in decimal.
fn plain_number(n: f64) -> String {
    let a = n.abs();
    if a != 0.0 && !(1e-7..1e21).contains(&a) {
        format!("{n:e}")
    } else {
        format!("{n}")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EditStyle {
    Percent,
    Date,
    Time,
    DateTime,
    Duration,
}

fn edit_style(format: &NumberFormat) -> Option<EditStyle> {
    use NumberFormatKind as K;
    if format.pattern.is_none() {
        match format.kind {
            K::Percent => return Some(EditStyle::Percent),
            K::Date => return Some(EditStyle::Date),
            K::Time => return Some(EditStyle::Time),
            K::DateTime => return Some(EditStyle::DateTime),
            K::Duration => return Some(EditStyle::Duration),
            _ => return None,
        }
    }
    let pattern = parsed_pattern(pattern_str(format)?)?;
    let first = pattern.sections.first()?;
    if !first.is_date() {
        return first
            .tokens
            .contains(&Token::Percent)
            .then_some(EditStyle::Percent);
    }
    let parts = || {
        first.tokens.iter().filter_map(|t| match t {
            Token::Date(part) => Some(*part),
            _ => None,
        })
    };
    if parts().any(|p| matches!(p, DatePart::Elapsed(..))) {
        return Some(EditStyle::Duration);
    }
    let calendar =
        parts().any(|p| matches!(p, DatePart::Year(_) | DatePart::Month(_) | DatePart::Day(_)));
    let clock = parts().any(|p| {
        matches!(
            p,
            DatePart::Hour(_)
                | DatePart::Minute(_)
                | DatePart::Second(_)
                | DatePart::Elapsed(Unit::Hours, _)
                | DatePart::AmPm { .. }
        )
    });
    Some(match (calendar, clock) {
        (true, true) => EditStyle::DateTime,
        (true, false) => EditStyle::Date,
        _ => EditStyle::Time,
    })
}

/// A cell's input as the formula bar shows it: a number in a cell of percent, date or time as
/// Sheets shows it there (`12%`, `1/2/2027`, `3:59:00 PM`); in a cell of plain text, without
/// the apostrophe that kept it text; otherwise as kept.
pub(crate) fn edit_text(input: &str, format: Option<&NumberFormat>) -> String {
    let Some(format) = format else {
        return input.to_owned();
    };
    if format.kind == NumberFormatKind::Text {
        return input.strip_prefix('\'').unwrap_or(input).to_owned();
    }
    if input.starts_with('=') {
        return input.to_owned();
    }
    let Some(style) = edit_style(format) else {
        return input.to_owned();
    };
    let Some(Value::Number(n)) = Value::parse(input) else {
        return input.to_owned();
    };
    if n < 0.0
        && matches!(
            style,
            EditStyle::Time | EditStyle::DateTime | EditStyle::Duration
        )
    {
        return input.to_owned();
    }
    let pattern = match style {
        EditStyle::Percent => return format!("{}%", digits::plain(n * 100.0)),
        EditStyle::Date => "M/d/yyyy",
        EditStyle::Time => "h:mm:ss AM/PM",
        EditStyle::DateTime => "M/d/yyyy h:mm:ss AM/PM",
        EditStyle::Duration => "[h]:mm:ss",
    };
    parsed_pattern(pattern)
        .and_then(|p| render::number(&p, n))
        .map_or_else(|| input.to_owned(), |(text, _)| text)
}

/// Most decimal places the toolbar adds.
const MAX_DECIMALS: usize = 30;

/// The format after Increase (`more`) or Decrease decimal places, as Sheets changes it: the
/// automatic format becomes a number format with one place more or fewer than the value shows;
/// another format has the places of each of its sections changed. `None` when nothing changes
/// (dates, times, plain text, no places to take away).
pub fn change_decimals(
    format: Option<&NumberFormat>,
    value: Option<&Value>,
    more: bool,
) -> Option<NumberFormat> {
    use NumberFormatKind as K;
    let kind = format.map_or(K::Automatic, |f| f.kind);
    if kind == K::Text {
        return None;
    }
    let pattern = format.and_then(pattern_of);
    let Some(pattern) = pattern else {
        let shown = match value {
            Some(Value::Number(n)) => digits::general(*n),
            _ => "0".into(),
        };
        let base = if shown.contains('E') {
            0
        } else {
            shown.split_once('.').map_or(0, |(_, f)| f.len())
        };
        let places = if more {
            (base + 1).min(MAX_DECIMALS)
        } else {
            base.saturating_sub(1)
        };
        let pattern = if places == 0 {
            "0".to_owned()
        } else {
            format!("0.{}", "0".repeat(places))
        };
        return Some(normalized(K::Number, pattern));
    };
    shift_decimals(&pattern, more).map(|p| normalized(kind, p))
}

fn normalized(kind: NumberFormatKind, pattern: String) -> NumberFormat {
    let pattern = (default_pattern(kind) != Some(pattern.as_str())).then_some(pattern);
    NumberFormat { kind, pattern }
}

/// One decimal place more or fewer in each section of digits of a pattern, its text left as
/// it is written.
fn shift_decimals(pattern: &str, more: bool) -> Option<String> {
    let mut chars: Vec<char> = pattern.chars().collect();
    // Which characters are the pattern's own, not inside quotes, after `\`, `_` or `*`, or in
    // brackets.
    let mut own = vec![false; chars.len()];
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '"' => {
                i += 1;
                while i < chars.len() && chars[i] != '"' {
                    i += 1;
                }
            }
            '\\' | '_' | '*' => i += 1,
            '[' => {
                while i < chars.len() && chars[i] != ']' {
                    i += 1;
                }
            }
            _ => own[i] = true,
        }
        i += 1;
    }
    let mut sections = Vec::new();
    let mut start = 0;
    for (i, &c) in chars.iter().enumerate() {
        if own[i] && c == ';' {
            sections.push(start..i);
            start = i + 1;
        }
    }
    sections.push(start..chars.len());
    let is_digit = |c: char| matches!(c, '0' | '#' | '?');
    let mut edits: Vec<(usize, Option<&str>, usize)> = Vec::new();
    for range in sections {
        let at = |i: usize| own[i].then_some(chars[i]);
        if range
            .clone()
            .any(|i| at(i).is_some_and(|c| "yYmMdDhHsS".contains(c)))
        {
            continue;
        }
        let end = range
            .clone()
            .find(|&i| {
                at(i).is_some_and(|c| c == 'E' || c == 'e')
                    && i + 1 < range.end
                    && at(i + 1).is_some_and(|c| c == '+' || c == '-')
            })
            .unwrap_or(range.end);
        let number = range.start..end;
        if !number
            .clone()
            .any(|i| at(i).is_some_and(|c| c == '0' || c == '#'))
        {
            continue;
        }
        let point = number.clone().find(|&i| at(i) == Some('.'));
        match point {
            Some(p) => {
                let run = (p + 1..end)
                    .take_while(|&i| at(i).is_some_and(is_digit))
                    .count();
                if more && run < MAX_DECIMALS {
                    edits.push((p + 1 + run, Some("0"), 0));
                } else if !more && run <= 1 {
                    edits.push((p, None, run + 1));
                } else if !more {
                    edits.push((p + run, None, 1));
                }
            }
            None if more => {
                let last = number
                    .clone()
                    .rev()
                    .find(|&i| at(i).is_some_and(is_digit))?;
                edits.push((last + 1, Some(".0"), 0));
            }
            None => (),
        }
    }
    if edits.is_empty() {
        return None;
    }
    usual_base::sort::sort_by_key(&mut edits, |&(at, ..)| std::cmp::Reverse(at));
    for (at, insert, remove) in edits {
        chars.drain(at..at + remove);
        if let Some(text) = insert {
            for (k, c) in text.chars().enumerate() {
                chars.insert(at + k, c);
            }
        }
    }
    Some(chars.into_iter().collect())
}
