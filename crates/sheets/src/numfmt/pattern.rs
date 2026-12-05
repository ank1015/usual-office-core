//! Sheets' number format patterns, read into sections of tokens.
//!
//! A pattern has up to four sections, split by `;`: for positive numbers, negative numbers,
//! zero, and text. Each holds digit placeholders (`0`, `#`, `?`), a decimal point, thousands
//! separators and scaling (`,`), `%`, scientific notation (`E+`, `E-`), text (`"…"`, `\x`, and
//! characters such as `$ - + ( ) : /` and space), the text value (`@`), space the width of a
//! character (`_x`), a fill (`*x`), date and time parts (`d`… `dddd`, `m`… `mmmmm`, `yy`,
//! `yyyy`, `h`, `hh`, `m`, `mm`, `s`, `ss`, `.0` after seconds, `AM/PM`, `A/P`), elapsed time
//! (`[h]`, `[m]`, `[s]`), a colour (`[Red]`) and a condition (`[<100]`).

/// Why a pattern cannot be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PatternError {
    Unterminated,
    UnknownBracket,
    TooManySections,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Placeholder {
    /// `0`: a digit, or 0.
    Zero,
    /// `#`: a digit, or nothing.
    Hash,
    /// `?`: a digit, or a space.
    Space,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Unit {
    Hours,
    Minutes,
    Seconds,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DatePart {
    /// `yy` or `yyyy`: 2 or 4 digits.
    Year(u8),
    /// `m` to `mmmmm`: 1, 01, Jan, January, J.
    Month(u8),
    /// `d` to `dddd`: 2, 02, Sat, Saturday.
    Day(u8),
    Hour(u8),
    Minute(u8),
    Second(u8),
    /// `m` or `mm`, a month or minutes by what is around it.
    MonthOrMinute(u8),
    /// `[h]`, `[mm]`…: elapsed time, with its least number of digits.
    Elapsed(Unit, u8),
    /// The digits of a fraction of a second, after `ss.`.
    Fraction(u8),
    /// `AM/PM` (true) or `A/P` (false), with whether written in lower case.
    AmPm {
        full: bool,
        lower: bool,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Token {
    Literal(String),
    Fill(char),
    Digit(Placeholder),
    Point,
    Comma,
    Percent,
    /// `E+` (true) or `E-` (false).
    Exponent(bool),
    /// `@`: the text value.
    Text,
    /// `General`: the number in the automatic format.
    General,
    Date(DatePart),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Comparison {
    Less,
    LessEqual,
    Greater,
    GreaterEqual,
    Equal,
    NotEqual,
}

impl Comparison {
    pub(crate) fn holds(self, n: f64, limit: f64) -> bool {
        match self {
            Self::Less => n < limit,
            Self::LessEqual => n <= limit,
            Self::Greater => n > limit,
            Self::GreaterEqual => n >= limit,
            Self::Equal => (n - limit).abs() < f64::EPSILON,
            Self::NotEqual => (n - limit).abs() >= f64::EPSILON,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum DateLocale {
    #[default]
    English,
    French,
    German,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Section {
    pub tokens: Vec<Token>,
    pub color: Option<&'static str>,
    pub condition: Option<(Comparison, f64)>,
    pub date_locale: DateLocale,
}

impl Section {
    pub(crate) fn is_date(&self) -> bool {
        self.tokens.iter().any(|t| matches!(t, Token::Date(_)))
    }

    pub(crate) fn has_digits(&self) -> bool {
        self.tokens
            .iter()
            .any(|t| matches!(t, Token::Digit(_) | Token::General))
    }

    pub(crate) fn has_text(&self) -> bool {
        self.tokens.iter().any(|t| matches!(t, Token::Text))
    }

    /// The fraction-of-a-second digits shown, at most 3.
    pub(crate) fn second_places(&self) -> u32 {
        self.tokens
            .iter()
            .filter_map(|t| match t {
                Token::Date(DatePart::Fraction(n)) => Some(u32::from(*n).min(3)),
                _ => None,
            })
            .max()
            .unwrap_or(0)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Pattern {
    pub sections: Vec<Section>,
}

/// The eight colours Sheets names, and `[Color1]` to `[Color8]` for the same.
const COLORS: [(&str, &str); 8] = [
    ("black", "#000000"),
    ("white", "#ffffff"),
    ("red", "#ff0000"),
    ("green", "#00ff00"),
    ("blue", "#0000ff"),
    ("yellow", "#ffff00"),
    ("magenta", "#ff00ff"),
    ("cyan", "#00ffff"),
];

impl Pattern {
    pub(crate) fn parse(pattern: &str) -> Result<Self, PatternError> {
        let chars: Vec<char> = pattern.chars().collect();
        let mut sections = vec![Section::default()];
        let mut i = 0;
        while i < chars.len() {
            let c = chars[i];
            let section = sections.last_mut().expect("there is always a section");
            let rest = &chars[i..];
            let tokens = &mut section.tokens;
            match c {
                ';' => {
                    if sections.len() == 4 {
                        return Err(PatternError::TooManySections);
                    }
                    sections.push(Section::default());
                }
                '"' => {
                    let end = rest[1..]
                        .iter()
                        .position(|&c| c == '"')
                        .ok_or(PatternError::Unterminated)?;
                    tokens.push(Token::Literal(rest[1..=end].iter().collect()));
                    i += end + 1;
                }
                '\\' => {
                    let next = *rest.get(1).ok_or(PatternError::Unterminated)?;
                    tokens.push(Token::Literal(next.into()));
                    i += 1;
                }
                '_' => {
                    rest.get(1).ok_or(PatternError::Unterminated)?;
                    tokens.push(Token::Literal(" ".into()));
                    i += 1;
                }
                '*' => {
                    let next = *rest.get(1).ok_or(PatternError::Unterminated)?;
                    tokens.push(Token::Fill(next));
                    i += 1;
                }
                '[' => {
                    let end = rest
                        .iter()
                        .position(|&c| c == ']')
                        .ok_or(PatternError::Unterminated)?;
                    let inside: String = rest[1..end].iter().collect();
                    bracket(section, &inside)?;
                    i += end;
                }
                '0' => tokens.push(Token::Digit(Placeholder::Zero)),
                '#' => tokens.push(Token::Digit(Placeholder::Hash)),
                '?' => tokens.push(Token::Digit(Placeholder::Space)),
                '.' => tokens.push(Token::Point),
                ',' => tokens.push(Token::Comma),
                '%' => tokens.push(Token::Percent),
                '@' => tokens.push(Token::Text),
                'E' | 'e' if matches!(rest.get(1), Some('+' | '-')) => {
                    tokens.push(Token::Exponent(rest[1] == '+'));
                    i += 1;
                }
                _ if starts_with(rest, "am/pm") => {
                    tokens.push(Token::Date(DatePart::AmPm {
                        full: true,
                        lower: c == 'a',
                    }));
                    i += 4;
                }
                _ if starts_with(rest, "a/p") => {
                    tokens.push(Token::Date(DatePart::AmPm {
                        full: false,
                        lower: c == 'a',
                    }));
                    i += 2;
                }
                _ if starts_with(rest, "general") => {
                    tokens.push(Token::General);
                    i += 6;
                }
                'y' | 'Y' | 'm' | 'M' | 'd' | 'D' | 'h' | 'H' | 's' | 'S' => {
                    let (part, run) = date_part(rest);
                    tokens.push(Token::Date(part));
                    i += run - 1;
                }
                _ => match tokens.last_mut() {
                    Some(Token::Literal(text)) => text.push(c),
                    _ => tokens.push(Token::Literal(c.into())),
                },
            }
            i += 1;
        }
        for section in &mut sections {
            resolve_dates(&mut section.tokens);
        }
        Ok(Self { sections })
    }
}

/// A run of one date letter (`yyyy`, `mm`, `dddd`…), and how many characters it takes.
fn date_part(rest: &[char]) -> (DatePart, usize) {
    let lower = rest[0].to_ascii_lowercase();
    let run = rest
        .iter()
        .take_while(|c| c.to_ascii_lowercase() == lower)
        .count();
    let n = u8::try_from(run).unwrap_or(u8::MAX);
    let part = match lower {
        'y' => DatePart::Year(if n <= 2 { 2 } else { 4 }),
        'm' if n <= 2 => DatePart::MonthOrMinute(n),
        'm' => DatePart::Month(n.min(5)),
        'd' => DatePart::Day(n.min(4)),
        'h' => DatePart::Hour(n.min(2)),
        _ => DatePart::Second(n.min(2)),
    };
    (part, run)
}

fn starts_with(chars: &[char], word: &str) -> bool {
    let mut n = 0;
    for w in word.chars() {
        match chars.get(n) {
            Some(c) if c.to_ascii_lowercase() == w => n += 1,
            _ => return false,
        }
    }
    true
}

fn bracket(section: &mut Section, inside: &str) -> Result<(), PatternError> {
    let lower = inside.to_ascii_lowercase();
    if let Some(&(_, hex)) = COLORS.iter().find(|(name, _)| *name == lower) {
        section.color = Some(hex);
        return Ok(());
    }
    if let Some(n) = lower.strip_prefix("color") {
        let index: usize = n.parse().map_err(|_| PatternError::UnknownBracket)?;
        if (1..=56).contains(&index) {
            section.color = COLORS.get(index - 1).map(|&(_, hex)| hex);
            return Ok(());
        }
        return Err(PatternError::UnknownBracket);
    }
    if let Some(currency) = inside.strip_prefix('$') {
        // `[$€-407]`: a currency symbol and the locale it is from.
        let (symbol, locale) = currency.split_once('-').unwrap_or((currency, ""));
        section.date_locale = match locale.to_ascii_lowercase().trim_start_matches('0') {
            "40c" => DateLocale::French,
            "407" => DateLocale::German,
            _ => DateLocale::English,
        };
        if !symbol.is_empty() {
            section.tokens.push(Token::Literal(symbol.into()));
        }
        return Ok(());
    }
    for (op, comparison) in [
        ("<=", Comparison::LessEqual),
        (">=", Comparison::GreaterEqual),
        ("<>", Comparison::NotEqual),
        ("<", Comparison::Less),
        (">", Comparison::Greater),
        ("=", Comparison::Equal),
    ] {
        if let Some(limit) = lower.strip_prefix(op) {
            let limit: f64 = limit
                .trim()
                .parse()
                .map_err(|_| PatternError::UnknownBracket)?;
            section.condition = Some((comparison, limit));
            return Ok(());
        }
    }
    let unit = match lower.chars().next() {
        Some('h') => Unit::Hours,
        Some('m') => Unit::Minutes,
        Some('s') => Unit::Seconds,
        _ => return Err(PatternError::UnknownBracket),
    };
    let first = lower.chars().next().unwrap_or_default();
    if !lower.chars().all(|c| c == first) {
        return Err(PatternError::UnknownBracket);
    }
    let width = u8::try_from(lower.len()).unwrap_or(u8::MAX);
    section
        .tokens
        .push(Token::Date(DatePart::Elapsed(unit, width)));
    Ok(())
}

/// Settles what only the tokens around can say: whether `m` is a month or minutes (minutes
/// after hours or before seconds), and that `.00` after seconds is a fraction of one. In a
/// section of dates, other digits and points are text.
fn resolve_dates(tokens: &mut Vec<Token>) {
    if !tokens.iter().any(|t| matches!(t, Token::Date(_))) {
        return;
    }
    let parts: Vec<(usize, DatePart)> = tokens
        .iter()
        .enumerate()
        .filter_map(|(i, t)| match t {
            Token::Date(part) if !matches!(part, DatePart::AmPm { .. }) => Some((i, *part)),
            _ => None,
        })
        .collect();
    for (k, &(i, part)) in parts.iter().enumerate() {
        if let DatePart::MonthOrMinute(n) = part {
            let after_hours = k > 0
                && matches!(
                    parts[k - 1].1,
                    DatePart::Hour(_) | DatePart::Elapsed(Unit::Hours, _)
                );
            let before_seconds = parts.get(k + 1).is_some_and(|&(_, p)| {
                matches!(p, DatePart::Second(_) | DatePart::Elapsed(Unit::Seconds, _))
            });
            tokens[i] = Token::Date(if after_hours || before_seconds {
                DatePart::Minute(n)
            } else {
                DatePart::Month(n)
            });
        }
    }
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        let after_seconds = matches!(
            out.last(),
            Some(Token::Date(
                DatePart::Second(_) | DatePart::Elapsed(Unit::Seconds, _)
            ))
        );
        if tokens[i] == Token::Point && after_seconds {
            let zeros = tokens[i + 1..]
                .iter()
                .take_while(|t| **t == Token::Digit(Placeholder::Zero))
                .count();
            if zeros > 0 {
                out.push(Token::Date(DatePart::Fraction(
                    u8::try_from(zeros).unwrap_or(u8::MAX),
                )));
                i += zeros + 1;
                continue;
            }
        }
        let token = match &tokens[i] {
            Token::Digit(Placeholder::Zero) => Token::Literal("0".into()),
            Token::Digit(Placeholder::Hash) => Token::Literal("#".into()),
            Token::Digit(Placeholder::Space) => Token::Literal("?".into()),
            Token::Point => Token::Literal(".".into()),
            Token::Comma => Token::Literal(",".into()),
            Token::Exponent(plus) => Token::Literal(if *plus { "E+" } else { "E-" }.into()),
            other => other.clone(),
        };
        out.push(token);
        i += 1;
    }
    *tokens = out;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sections_tokens_and_brackets() {
        let p = Pattern::parse(r##"[Red][>=100]"$"#,##0.00;\(0\);"zero";@"##).unwrap();
        assert_eq!(p.sections.len(), 4);
        assert_eq!(p.sections[0].color, Some("#ff0000"));
        assert_eq!(
            p.sections[0].condition,
            Some((Comparison::GreaterEqual, 100.0))
        );
        assert_eq!(p.sections[0].tokens[0], Token::Literal("$".into()));
        assert_eq!(p.sections[1].tokens[0], Token::Literal("(".into()));
        assert!(p.sections[3].has_text());
        assert_eq!(
            Pattern::parse("\"open").unwrap_err(),
            PatternError::Unterminated
        );
        assert_eq!(
            Pattern::parse("0;0;0;@;0").unwrap_err(),
            PatternError::TooManySections
        );
        assert_eq!(
            Pattern::parse("[Purple]0").unwrap_err(),
            PatternError::UnknownBracket
        );
        assert_eq!(
            Pattern::parse("[$€-407]0").unwrap().sections[0].tokens[0],
            Token::Literal("€".into())
        );
    }

    #[test]
    fn m_is_minutes_after_hours_or_before_seconds() {
        let parts = |p: &str| -> Vec<DatePart> {
            Pattern::parse(p).unwrap().sections[0]
                .tokens
                .iter()
                .filter_map(|t| match t {
                    Token::Date(d) => Some(*d),
                    _ => None,
                })
                .collect()
        };
        assert_eq!(
            parts("m/d/yy h:mm"),
            [
                DatePart::Month(1),
                DatePart::Day(1),
                DatePart::Year(2),
                DatePart::Hour(1),
                DatePart::Minute(2)
            ]
        );
        assert_eq!(
            parts("mm:ss.00"),
            [
                DatePart::Minute(2),
                DatePart::Second(2),
                DatePart::Fraction(2)
            ]
        );
        assert_eq!(
            parts("[h]:mm"),
            [DatePart::Elapsed(Unit::Hours, 1), DatePart::Minute(2)]
        );
        assert_eq!(parts("mmmm"), [DatePart::Month(4)]);
    }
}
