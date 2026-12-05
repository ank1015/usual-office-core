//! Typed numbers as Sheets reads them in en-US: with a currency sign, thousands separators, a
//! percent sign or an exponent, and dates and times. Each comes with the format Sheets gives
//! the cell. Plain numbers (`42`, `-1.5`) are not here: they need no format.
//!
//! A date typed without its year (`1/2`, `Jan 2`, `2-Jan`) is in the current year, as in
//! Sheets: the caller says which year that is, from the clock the app gives the engine.

use super::date::{MONTHS, serial};
use crate::{NumberFormat, NumberFormatKind};

/// A typed number and the format it was typed in.
#[derive(Debug, Clone, PartialEq)]
pub struct Typed {
    pub number: f64,
    pub format: NumberFormat,
}

fn format(kind: NumberFormatKind, pattern: Option<&str>) -> NumberFormat {
    NumberFormat {
        kind,
        pattern: pattern.map(str::to_owned),
    }
}

/// What a typed input stands for, when it is a number written with more than digits. A date
/// typed without a year is in `this_year`.
pub fn read(input: &str, this_year: i32) -> Option<Typed> {
    let input = input.trim();
    if input.is_empty() || is_plain_number(input) {
        return None;
    }
    number(input)
        .or_else(|| fraction(input))
        .or_else(|| moment(input, this_year))
}

/// Fast check for plain integers and decimals (`42`, `-1.5`): they never produce a typed format.
pub(super) fn is_plain_number(input: &str) -> bool {
    let bytes = input.as_bytes();
    let mut i = usize::from(matches!(bytes.first(), Some(b'+' | b'-')));
    let mut digits = false;
    let mut dot = false;
    while i < bytes.len() {
        match bytes[i] {
            b'0'..=b'9' => digits = true,
            b'.' if !dot => dot = true,
            _ => return false,
        }
        i += 1;
    }
    digits
}

/// A whole number and a fraction, `1 1/4` or `0 3/8`, as Sheets reads it: the number, in a
/// format of fractions with as many digits as the fraction was typed with (`# ?/?`, `# ??/??`).
/// A fraction alone (`1/4`) is a date.
fn fraction(input: &str) -> Option<Typed> {
    let (sign, rest) = match input.strip_prefix('-') {
        Some(rest) => (-1.0, rest),
        None => (1.0, input.strip_prefix('+').unwrap_or(input)),
    };
    let (whole, fraction) = rest.split_once(' ')?;
    let (numerator, denominator) = fraction.trim_start().split_once('/')?;
    let digits = numerator.len().max(denominator.len());
    let whole = number_of(whole, 9)?;
    let numerator = number_of(numerator, 3)?;
    let denominator = number_of(denominator, 3)?;
    if denominator == 0 {
        return None;
    }
    let places = "?".repeat(digits);
    Some(Typed {
        number: sign * (f64::from(whole) + f64::from(numerator) / f64::from(denominator)),
        format: format(
            NumberFormatKind::Custom,
            Some(&format!("# {places}/{places}")),
        ),
    })
}

struct NumberPrefix<'a> {
    rest: &'a str,
    negative: bool,
    currency: bool,
    parenthesized: bool,
}

fn number_prefix(input: &str) -> Option<NumberPrefix<'_>> {
    let enclosed = input
        .strip_prefix('(')
        .and_then(|inside| inside.strip_suffix(')'))
        .map(str::trim);
    let input = enclosed.unwrap_or(input);
    let parenthesized = enclosed.is_some();
    let sign = input.starts_with(['-', '+']);
    let negative = input.starts_with('-');
    let rest = input.strip_prefix(['-', '+']).unwrap_or(input);
    let currency = rest.strip_prefix('$').map(str::trim_start);
    let mut rest = currency.unwrap_or(rest);
    if parenthesized && (sign || rest.starts_with(['-', '+'])) {
        return None;
    }
    let negative = if currency.is_some() && !sign && !parenthesized {
        let negative = rest.starts_with('-');
        rest = rest.strip_prefix(['-', '+']).unwrap_or(rest);
        negative
    } else {
        negative || parenthesized
    };
    Some(NumberPrefix {
        rest,
        negative,
        currency: currency.is_some(),
        parenthesized,
    })
}

/// `$1,234.50`, `-$5`, `12%`, `1,234`, `1.5e3`.
fn number(input: &str) -> Option<Typed> {
    let NumberPrefix {
        mut rest,
        negative,
        currency,
        parenthesized,
    } = number_prefix(input)?;
    let percent = if let Some(r) = rest.strip_suffix('%') {
        rest = r.trim_end();
        true
    } else {
        false
    };
    let (mantissa, exponent) = match rest.find(['e', 'E']) {
        Some(i) => (&rest[..i], Some(&rest[i + 1..])),
        None => (rest, None),
    };
    let (whole, fraction) = match mantissa.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (mantissa, None),
    };
    if fraction.is_some_and(|f| !f.bytes().all(|b| b.is_ascii_digit())) {
        return None;
    }
    let commas = whole.contains(',');
    if commas {
        let mut groups = whole.split(',');
        let first = groups.next()?;
        if first.is_empty()
            || first.len() > 3
            || !first.bytes().all(|b| b.is_ascii_digit())
            || !groups.all(|g| g.len() == 3 && g.bytes().all(|b| b.is_ascii_digit()))
        {
            return None;
        }
    } else if !whole.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let digits = whole.len() + fraction.map_or(0, str::len);
    if digits == 0 {
        return None;
    }
    if let Some(e) = exponent {
        let e = e.strip_prefix(['+', '-']).unwrap_or(e);
        if e.is_empty() || !e.bytes().all(|b| b.is_ascii_digit()) || commas || currency || percent {
            return None;
        }
    }
    let kinds = usize::from(currency) + usize::from(percent);
    if kinds > 1 || (kinds == 0 && !commas && exponent.is_none() && !parenthesized) {
        return None;
    }
    let plain: String = rest.chars().filter(|&c| c != ',').collect();
    let mut n: f64 = limit_precision(&plain)
        .as_deref()
        .unwrap_or(&plain)
        .parse()
        .ok()?;
    if !n.is_finite() {
        return None;
    }
    if percent {
        n /= 100.0;
    }
    if negative {
        n = -n;
    }
    let decimals = fraction.is_some_and(|f| !f.is_empty());
    let format = if currency {
        format(
            if decimals {
                NumberFormatKind::Currency
            } else {
                NumberFormatKind::CurrencyRounded
            },
            None,
        )
    } else if percent {
        format(NumberFormatKind::Percent, (!decimals).then_some("0%"))
    } else if exponent.is_some() {
        format(NumberFormatKind::Scientific, None)
    } else if commas {
        format(NumberFormatKind::Number, (!decimals).then_some("#,##0"))
    } else {
        format(NumberFormatKind::Automatic, None)
    };
    Some(Typed { number: n, format })
}

/// Replaces digits after the fifteenth significant digit before conversion to a double.
pub(super) fn limit_precision(input: &str) -> Option<String> {
    let end = input.find(['e', 'E']).unwrap_or(input.len());
    let mut significant = 0;
    let mut first_discarded = None;
    for (i, b) in input.bytes().take(end).enumerate() {
        if b.is_ascii_digit() && (significant > 0 || b != b'0') {
            significant += 1;
            if significant > 15 && b != b'0' {
                first_discarded = Some(i);
                break;
            }
        }
    }
    let start = first_discarded?;
    let mut bytes = input.as_bytes().to_vec();
    for b in &mut bytes[start..end] {
        if b.is_ascii_digit() {
            *b = b'0';
        }
    }
    String::from_utf8(bytes).ok()
}

fn entered_date(year: i32, month: i32, day: i32) -> Option<i32> {
    (year >= 1900).then(|| serial(year, month, day)).flatten()
}

/// A date, a time, both, or a duration (a time of 24 hours or more).
fn moment(input: &str, this_year: i32) -> Option<Typed> {
    let words: Vec<&str> = input.split_whitespace().collect();
    // A date takes one word (`1/2/2027`, `2-Jan-2027`), two (`Jan 2`) or three
    // (`Jan 2, 2027`); a time one or two (`3:59 PM`).
    for date_words in [0, 1, 2, 3] {
        if date_words > words.len() {
            continue;
        }
        let (date_part, time_part) = words.split_at(date_words);
        let date = match date_part {
            [] => None,
            [one] => match numeric_date(one, this_year).or_else(|| dashed_date(one, this_year)) {
                Some(date) => Some(date),
                None => continue,
            },
            _ => match named_date(date_part, this_year) {
                Some(date) => Some(date),
                None => continue,
            },
        };
        let time = match time_part {
            [] => None,
            _ => match time(&time_part.join(" ")) {
                Some(t) => Some(t),
                None => continue,
            },
        };
        return match (date, time) {
            (Some((day, pattern)), None) => Some(Typed {
                number: f64::from(day),
                format: format(NumberFormatKind::Date, pattern),
            }),
            (None, Some(time)) if time.seconds >= 86_400.0 => Some(Typed {
                number: time.seconds / 86_400.0,
                format: format(NumberFormatKind::Duration, None),
            }),
            (None, Some(time)) => Some(Typed {
                number: time.seconds / 86_400.0,
                format: format(NumberFormatKind::Time, time.pattern),
            }),
            (Some((day, _)), Some(time)) if time.seconds < 86_400.0 => Some(Typed {
                number: f64::from(day) + time.seconds / 86_400.0,
                format: format(NumberFormatKind::DateTime, None),
            }),
            _ => None,
        };
    }
    None
}

fn number_of(s: &str, max_len: usize) -> Option<i32> {
    if s.is_empty() || s.len() > max_len || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

/// A year as typed: two digits are 2000 to 2029 or 1930 to 1999, as Sheets reads them.
fn year_of(s: &str) -> Option<i32> {
    let year = number_of(s, 4)?;
    match s.len() {
        1 | 2 if year < 30 => Some(2000 + year),
        1 | 2 => Some(1900 + year),
        4 => Some(year),
        _ => None,
    }
}

/// `1/2/2027`, `1-2-27`, `2027-01-02`, `2027/1/2`, and `1/2` or `1-2` in this year.
fn numeric_date(word: &str, this_year: i32) -> Option<(i32, Option<&'static str>)> {
    let separator = if word.contains('/') { '/' } else { '-' };
    let parts: Vec<&str> = word.split(separator).collect();
    if let [a, b] = parts[..] {
        let day = entered_date(this_year, number_of(a, 2)?, number_of(b, 2)?)?;
        return Some((day, Some("d-mmm")));
    }
    let [a, b, c] = parts[..] else {
        return None;
    };
    if a.len() == 4 {
        let day = entered_date(year_of(a)?, number_of(b, 2)?, number_of(c, 2)?)?;
        let pattern = (separator == '-').then_some("yyyy-mm-dd");
        return Some((day, pattern));
    }
    let day = entered_date(year_of(c)?, number_of(a, 2)?, number_of(b, 2)?)?;
    Some((day, None))
}

fn month_of(word: &str) -> Option<(i32, bool)> {
    let word = word.trim_end_matches('.').to_ascii_lowercase();
    if word.len() < 3 {
        return None;
    }
    MONTHS.iter().zip(1..).find_map(|(name, n)| {
        let name = name.to_ascii_lowercase();
        if name == word {
            Some((n, name.len() > 3))
        } else if name.starts_with(&word) && word.len() == 3 {
            Some((n, false))
        } else {
            None
        }
    })
}

/// `2-Jan-2027`, `2-January-27`, and `2-Jan` in this year.
fn dashed_date(word: &str, this_year: i32) -> Option<(i32, Option<&'static str>)> {
    let parts: Vec<&str> = word.split('-').collect();
    let (day, month, year) = match parts[..] {
        [d, m] => (d, m, None),
        [d, m, y] => (d, m, Some(y)),
        _ => return None,
    };
    let (month, full) = month_of(month)?;
    let day = number_of(day, 2)?;
    let pattern = match (year.map(str::len), full) {
        (None, false) => "d-mmm",
        (None, true) => "d-mmmm",
        (Some(..=2), false) => "d-mmm-yy",
        (Some(..=2), true) => "d-mmmm-yy",
        (Some(_), false) => "d-mmm-yyyy",
        (Some(_), true) => "d-mmmm-yyyy",
    };
    let year = match year {
        Some(y) => year_of(y)?,
        None => this_year,
    };
    Some((entered_date(year, month, day)?, Some(pattern)))
}

/// `Jan 2, 2027`, `January 2 2027`, `2 Jan 2027`, and `Jan 2` or `2 Jan` in this year.
fn named_date(words: &[&str], this_year: i32) -> Option<(i32, Option<&'static str>)> {
    if let [a, b] = words {
        if let Some((month, full)) = month_of(a) {
            let day = entered_date(this_year, month, number_of(b, 2)?)?;
            return Some((day, Some(if full { "mmmm d" } else { "mmm d" })));
        }
        let (month, full) = month_of(b)?;
        let day = entered_date(this_year, month, number_of(a, 2)?)?;
        return Some((day, Some(if full { "d mmmm" } else { "d mmm" })));
    }
    let [a, b, c] = words else {
        return None;
    };
    if let Some((month, full)) = month_of(a) {
        let day = number_of(b.strip_suffix(',').unwrap_or(b), 2)?;
        let day = entered_date(year_of(c)?, month, day)?;
        return Some((day, Some(if full { "mmmm d, yyyy" } else { "mmm d, yyyy" })));
    }
    let (month, full) = month_of(b)?;
    let day = entered_date(year_of(c)?, month, number_of(a, 2)?)?;
    Some((day, Some(if full { "d mmmm yyyy" } else { "d mmm yyyy" })))
}

struct Time {
    seconds: f64,
    pattern: Option<&'static str>,
}

/// `3:59 PM`, `3:59:30pm`, `3 PM`, `15:59`, `15:59:00`, `15:59:00.5`, `36:00` (a duration).
fn time(text: &str) -> Option<Time> {
    let lower = text.to_ascii_lowercase();
    let (clock, half) = if let Some(c) = lower.strip_suffix("am").or(lower.strip_suffix('a')) {
        (c.trim_end(), Some(false))
    } else if let Some(c) = lower.strip_suffix("pm").or(lower.strip_suffix('p')) {
        (c.trim_end(), Some(true))
    } else {
        (lower.as_str(), None)
    };
    let parts: Vec<&str> = clock.split(':').collect();
    if parts.len() > 3 || (parts.len() == 1 && half.is_none()) {
        return None;
    }
    let hours = number_of(parts[0], 5)?;
    let minutes = match parts.get(1) {
        Some(m) if m.len() == 2 => number_of(m, 2)?,
        Some(_) => return None,
        None => 0,
    };
    let (seconds, fraction) = match parts.get(2) {
        Some(s) => {
            let (whole, fraction) = match s.split_once('.') {
                Some((w, f)) if f.bytes().all(|b| b.is_ascii_digit()) => (w, Some(f)),
                Some(_) => return None,
                None => (*s, None),
            };
            if whole.len() != 2 {
                return None;
            }
            let fraction: f64 = match fraction {
                Some(f) if !f.is_empty() => format!("0.{f}").parse().ok()?,
                _ => 0.0,
            };
            (number_of(whole, 2)?, fraction)
        }
        None => (0, 0.0),
    };
    if minutes > 59 || seconds > 59 {
        return None;
    }
    let hours = match half {
        Some(pm) => {
            if !(1..=12).contains(&hours) {
                return None;
            }
            hours % 12 + if pm { 12 } else { 0 }
        }
        None => hours,
    };
    let pattern = match (half.is_some(), parts.len(), fraction > 0.0) {
        (_, _, true) => Some("h:mm:ss.000 AM/PM"),
        (true, 3, false) => None,
        (true, _, false) => Some("h:mm AM/PM"),
        (false, 3, false) => Some("H:mm:ss"),
        (false, _, false) => Some("H:mm"),
    };
    Some(Time {
        seconds: f64::from(hours * 3600 + minutes * 60 + seconds) + fraction,
        pattern,
    })
}
