//! A value written out by a pattern's section.

use super::date::{MONTHS, Moment, WEEKDAYS, moment};
use super::digits::{Digits, general};
use super::pattern::{DateLocale, DatePart, Pattern, Placeholder, Section, Token, Unit};

/// Marks where a fill (`*x`) is in a rendered text: the character after it is the one repeated
/// to fill the cell's width. A character of Unicode's private use area, which no pattern holds.
pub(crate) const FILL_MARK: char = '\u{10FFFD}';

/// What a number shows by a pattern: its text and colour. `None` when the pattern cannot show
/// it (a date out of the calendar's years), for the automatic format to show instead.
pub(crate) fn number(pattern: &Pattern, n: f64) -> Option<(String, Option<&'static str>)> {
    let (section, minus) = pick(pattern, n)?;
    let text = if section.is_date() {
        if n < 0.0
            && section.tokens.iter().any(|token| {
                matches!(
                    token,
                    Token::Date(
                        DatePart::Hour(_)
                            | DatePart::Minute(_)
                            | DatePart::Second(_)
                            | DatePart::Elapsed(..)
                    )
                )
            })
        {
            "########".into()
        } else {
            date(section, if minus { n } else { n.abs() })?
        }
    } else if section.tokens.contains(&Token::General) {
        let mut out = String::new();
        for token in &section.tokens {
            match token {
                Token::General => out.push_str(&general(if minus { n } else { n.abs() })),
                other => out.push_str(&literal(other)),
            }
        }
        out
    } else {
        let body = match fraction_layout(&section.tokens) {
            Some(parts) => fraction(&section.tokens, &parts, n.abs()),
            None => digits(section, n.abs()),
        };
        if minus && n < 0.0 {
            format!("-{body}")
        } else {
            body
        }
    };
    Some((text, section.color))
}

/// The text section: the fourth, or the last when it holds `@` and no digits.
fn text_section(pattern: &Pattern) -> Option<usize> {
    let last = pattern.sections.len() - 1;
    let section = &pattern.sections[last];
    (last == 3 || (section.has_text() && !section.has_digits() && !section.is_date()))
        .then_some(last)
}

/// The section a number is shown by, and whether it is given a minus sign.
fn pick(pattern: &Pattern, n: f64) -> Option<(&Section, bool)> {
    let text = text_section(pattern);
    let mut numeric = [None; 4];
    let mut count = 0;
    for (i, section) in pattern.sections.iter().enumerate() {
        if Some(i) != text && count < 4 {
            numeric[count] = Some(section);
            count += 1;
        }
    }
    if count == 0 {
        return None;
    }
    let slice = &numeric[..count];
    if slice.iter().flatten().any(|s| s.condition.is_some()) {
        for section in slice.iter().take(2).flatten() {
            if let Some((comparison, limit)) = section.condition
                && comparison.holds(n, limit)
            {
                return Some((section, n < 0.0));
            }
        }
        let rest = slice.iter().flatten().find(|s| s.condition.is_none())?;
        return Some((rest, n < 0.0));
    }
    let at = |i: usize| numeric[i].expect("numeric section exists");
    Some(match count {
        1 => (at(0), n < 0.0),
        2 if n < 0.0 => (at(1), false),
        2 => (at(0), false),
        _ if n < 0.0 => (at(1), false),
        _ if n == 0.0 => (at(2), false),
        _ => (at(0), false),
    })
}

/// Text by the text section; as it is without one.
pub(crate) fn text(pattern: &Pattern, value: &str) -> (String, Option<&'static str>) {
    let Some(i) = text_section(pattern) else {
        return (value.to_owned(), None);
    };
    let section = &pattern.sections[i];
    let mut out = String::new();
    for token in &section.tokens {
        match token {
            Token::Text => out.push_str(value),
            Token::Literal(s) => out.push_str(s),
            Token::Fill(c) => {
                out.push(FILL_MARK);
                out.push(*c);
            }
            _ => (),
        }
    }
    (out, section.color)
}

/// The parts of a section of digits.
struct Layout {
    /// Where the decimal point and the exponent are, among the tokens.
    point: Option<usize>,
    exponent: Option<usize>,
    thousands: bool,
    /// Commas that divide by 1,000 each, and which tokens they are.
    scaling: Vec<usize>,
    separators: Vec<usize>,
}

fn layout(tokens: &[Token]) -> Layout {
    let exponent = tokens.iter().position(|t| matches!(t, Token::Exponent(_)));
    let point = tokens
        .iter()
        .take(exponent.unwrap_or(tokens.len()))
        .position(|t| *t == Token::Point);
    let is_digit = |t: &Token| matches!(t, Token::Digit(_));
    let int_end = point.or(exponent).unwrap_or(tokens.len());
    let number_end = exponent.unwrap_or(tokens.len());
    let last_digit = tokens[..number_end].iter().rposition(is_digit);
    let mut scaling = Vec::new();
    let mut separators = Vec::new();
    for (i, token) in tokens.iter().enumerate() {
        if *token != Token::Comma {
            continue;
        }
        let digit_before = tokens[..i].iter().any(is_digit);
        let digit_after_in_int = i < int_end && tokens[i + 1..int_end].iter().any(is_digit);
        if digit_before && digit_after_in_int {
            separators.push(i);
        } else if last_digit
            .is_some_and(|last| i > last && tokens[last + 1..i].iter().all(|t| *t == Token::Comma))
        {
            scaling.push(i);
        }
    }
    Layout {
        point,
        exponent,
        thousands: !separators.is_empty(),
        scaling,
        separators,
    }
}

fn digits(section: &Section, n: f64) -> String {
    let tokens = &section.tokens;
    let layout = layout(tokens);
    let percents = tokens.iter().filter(|t| **t == Token::Percent).count();
    let mut n = n;
    for _ in 0..percents {
        n *= 100.0;
    }
    for _ in &layout.scaling {
        n /= 1000.0;
    }
    let int_end = layout.point.or(layout.exponent).unwrap_or(tokens.len());
    let frac_end = layout.exponent.unwrap_or(tokens.len());
    let frac_count = match layout.point {
        Some(p) => tokens[p + 1..frac_end]
            .iter()
            .filter(|t| matches!(t, Token::Digit(_)))
            .count(),
        None => 0,
    };
    let value = Digits::new(n);
    let (whole, fraction, exponent) = if layout.exponent.is_some() {
        let int_places: Vec<Placeholder> = tokens[..int_end]
            .iter()
            .filter_map(|t| match t {
                Token::Digit(p) => Some(*p),
                _ => None,
            })
            .collect();
        let (w, f, e) = scientific(&value, &int_places, frac_count);
        (w, f, Some(e))
    } else {
        let (w, f) = value.fixed(frac_count);
        (w, f, None)
    };
    let mut out = whole_part(
        &tokens[..int_end],
        &whole,
        layout.thousands,
        &layout.separators,
        &layout.scaling,
    );
    if let Some(p) = layout.point {
        out.push('.');
        out.push_str(&fraction_part(&tokens[p + 1..frac_end], &fraction));
    }
    if let (Some(e), Some(exp)) = (layout.exponent, exponent) {
        let Token::Exponent(plus) = tokens[e] else {
            unreachable!("the exponent is an exponent token")
        };
        out.push('E');
        if exp < 0 {
            out.push('-');
        } else if plus {
            out.push('+');
        }
        let exp_digits = exp.unsigned_abs().to_string();
        out.push_str(&whole_part(&tokens[e + 1..], &exp_digits, false, &[], &[]));
    }
    out
}

/// The mantissa's whole and fraction digits, and the exponent.
fn scientific(
    value: &Digits,
    int_places: &[Placeholder],
    decimals: usize,
) -> (String, String, i32) {
    let k = i32::try_from(int_places.len().max(1)).unwrap_or(1);
    let engineering = k > 1 && int_places.first() == Some(&Placeholder::Hash);
    let fixed_digits = i32::try_from(
        int_places
            .iter()
            .filter(|p| **p != Placeholder::Hash)
            .count()
            .max(1),
    )
    .unwrap_or(1);
    if value.is_zero() {
        let (w, f) = value.fixed(decimals);
        return (w, f, 0);
    }
    let first = value.exponent();
    let mut exp = if engineering {
        first.div_euclid(k) * k
    } else {
        first - (fixed_digits - 1)
    };
    let (mut w, mut f) = value.shifted(-exp).fixed(decimals);
    let allowed = if engineering { k } else { fixed_digits };
    if i32::try_from(w.len()).unwrap_or(i32::MAX) > allowed {
        exp += if engineering { k } else { 1 };
        (w, f) = value.shifted(-exp).fixed(decimals);
    }
    (w, f, exp)
}

/// The whole part: its digits put in the placeholders from the right, the leftmost taking all
/// that remain, with thousands separators, and the text between them.
fn whole_part(
    tokens: &[Token],
    whole: &str,
    thousands: bool,
    separators: &[usize],
    scaling: &[usize],
) -> String {
    let digits: Vec<char> = whole.chars().collect();
    let first_place = tokens.iter().position(|t| matches!(t, Token::Digit(_)));
    let mut remaining = digits.len();
    let mut position = 0_usize;
    let mut reversed: Vec<char> = Vec::new();
    let mut push = |c: char, reversed: &mut Vec<char>| {
        if thousands && position > 0 && position.is_multiple_of(3) {
            reversed.push(if c == ' ' { ' ' } else { ',' });
        }
        reversed.push(c);
        position += 1;
    };
    for (i, token) in tokens.iter().enumerate().rev() {
        match token {
            Token::Digit(place) => {
                let take = if Some(i) == first_place {
                    remaining
                } else {
                    remaining.min(1)
                };
                for _ in 0..take {
                    remaining -= 1;
                    push(digits[remaining], &mut reversed);
                }
                if take == 0 {
                    match place {
                        Placeholder::Zero => push('0', &mut reversed),
                        Placeholder::Space => push(' ', &mut reversed),
                        Placeholder::Hash => (),
                    }
                }
            }
            Token::Comma if separators.contains(&i) || scaling.contains(&i) => (),
            other => reversed.extend(literal(other).chars().rev()),
        }
    }
    reversed.iter().rev().collect()
}

/// The fraction part: digits from the left, trailing zeros dropped for `#` and spaced for `?`.
fn fraction_part(tokens: &[Token], fraction: &str) -> String {
    let digits: Vec<char> = fraction.chars().collect();
    let mut out = String::new();
    let mut k = 0;
    for token in tokens {
        match token {
            Token::Digit(place) => {
                let d = digits.get(k).copied().unwrap_or('0');
                let trailing = digits[k.min(digits.len())..].iter().all(|&c| c == '0');
                k += 1;
                match (place, trailing) {
                    (_, false) | (Placeholder::Zero, true) => out.push(d),
                    (Placeholder::Space, true) => out.push(' '),
                    (Placeholder::Hash, true) => (),
                }
            }
            Token::Comma => (),
            other => out.push_str(&literal(other)),
        }
    }
    out
}

/// Where a section of fractions (`# ?/?`, `?/8`) has its parts.
struct FractionLayout {
    /// The numerator's placeholders are `tokens[numerator..slash]`; before them, the whole part.
    numerator: usize,
    /// The text token that starts with `/`.
    slash: usize,
    denominator: Denominator,
    /// The text after the denominator, in the slash's token, and the tokens after it from here.
    suffix: String,
    rest: usize,
}

enum Denominator {
    /// `?/8`: always eighths.
    Fixed(u32),
    /// `?/??`: the nearest fraction with at most that many digits below.
    Places(Vec<Placeholder>),
}

/// A section's fraction, when it is one: a slash with digit placeholders just before it, and a
/// number or placeholders just after, in a section with no decimal point or exponent.
fn fraction_layout(tokens: &[Token]) -> Option<FractionLayout> {
    if tokens
        .iter()
        .any(|t| matches!(t, Token::Point | Token::Exponent(_) | Token::Percent))
    {
        return None;
    }
    let slash = tokens
        .iter()
        .position(|t| matches!(t, Token::Literal(s) if s.starts_with('/')))?;
    let numerator = tokens[..slash]
        .iter()
        .rposition(|t| !matches!(t, Token::Digit(_)))
        .map_or(0, |i| i + 1);
    if numerator == slash {
        return None;
    }
    let Token::Literal(text) = &tokens[slash] else {
        return None;
    };
    let after = &text[1..];
    let fixed: String = after.chars().take_while(char::is_ascii_digit).collect();
    if !fixed.is_empty() {
        let denominator: u32 = fixed.parse().ok().filter(|&d| d > 0)?;
        return Some(FractionLayout {
            numerator,
            slash,
            denominator: Denominator::Fixed(denominator),
            suffix: after[fixed.len()..].to_owned(),
            rest: slash + 1,
        });
    }
    if !after.is_empty() {
        return None;
    }
    let places: Vec<Placeholder> = tokens[slash + 1..]
        .iter()
        .map_while(|t| match t {
            Token::Digit(p) => Some(*p),
            _ => None,
        })
        .collect();
    if places.is_empty() {
        return None;
    }
    let rest = slash + 1 + places.len();
    Some(FractionLayout {
        numerator,
        slash,
        denominator: Denominator::Places(places),
        suffix: String::new(),
        rest,
    })
}

/// The fraction Excel shows for `x` (from 0 to 1) with a denominator of at most `most`: the
/// last convergent of its continued fraction that fits, in lowest terms. Excel does not look
/// between convergents, so `# ??/??` shows 3.14159 as `3 1/7`, not the nearer `3 14/99`.
#[allow(clippy::cast_precision_loss)]
fn nearest_fraction(x: f64, most: u32) -> (u32, u32) {
    let most = u64::from(most);
    // The convergents h/k, from 0/1 (and 1/0 before it).
    let (mut h, mut k) = ((1_u64, 0_u64), (0_u64, 1_u64));
    let mut rest = x;
    for _ in 0..64 {
        let whole = rest.floor();
        if !whole.is_finite() || whole > 1e12 {
            break;
        }
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let a = whole as u64;
        let next = (a * h.0 + h.1, a * k.0 + k.1);
        if next.1 > most {
            break;
        }
        (h, k) = ((next.0, h.0), (next.1, k.0));
        let fraction = rest - whole;
        if fraction < 1e-9 || (x - h.0 as f64 / k.0 as f64).abs() < 1e-12 {
            break;
        }
        rest = 1.0 / fraction;
    }
    if k.0 == 0 {
        return (0, 1);
    }
    (
        u32::try_from(h.0).unwrap_or(u32::MAX),
        u32::try_from(k.0).unwrap_or(1),
    )
}

/// A number as a fraction: a whole part and a fraction when the section has a whole part
/// (`# ?/?`: `1 1/4`), the whole number in the numerator when not (`?/?`: `5/4`). The numerator
/// is aligned right in its placeholders, the denominator left, `?` keeping the room.
fn fraction(tokens: &[Token], parts: &FractionLayout, x: f64) -> String {
    let mixed = tokens[..parts.numerator]
        .iter()
        .any(|t| matches!(t, Token::Digit(_)));
    let mut whole = if mixed { x.trunc() } else { 0.0 };
    let part = x - whole;
    let (mut above, below) = match &parts.denominator {
        Denominator::Fixed(d) => {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let above = (part * f64::from(*d)).round().min(f64::from(u32::MAX)) as u32;
            (above, *d)
        }
        Denominator::Places(places) => {
            // At most four digits: the search is over every denominator.
            let digits = u32::try_from(places.len().min(4)).unwrap_or(4);
            let most = 10_u32.pow(digits) - 1;
            if mixed {
                nearest_fraction(part, most)
            } else {
                let (a, b) = nearest_fraction(part.fract(), most);
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let wholes = part.trunc().min(f64::from(u32::MAX / 10_000)) as u32;
                (wholes * b + a, b)
            }
        }
    };
    if mixed && above >= below {
        whole += f64::from(above / below);
        above %= below;
    }
    let mut out = String::new();
    let int_tokens = &tokens[..parts.numerator];
    if mixed {
        let int = layout(int_tokens);
        let digits = Digits::new(whole).fixed(0).0;
        // Nothing but a fraction: the whole part shows no 0 unless the pattern asks for one.
        let digits = if digits.is_empty() && above == 0 {
            "0".to_owned()
        } else {
            digits
        };
        out.push_str(&whole_part(
            int_tokens,
            &digits,
            int.thousands,
            &int.separators,
            &int.scaling,
        ));
    } else {
        out.push_str(&whole_part(int_tokens, "", false, &[], &[]));
    }
    let numerator_tokens = &tokens[parts.numerator..parts.slash];
    let mut fraction = whole_part(numerator_tokens, &above.to_string(), false, &[], &[]);
    fraction.push('/');
    match &parts.denominator {
        Denominator::Fixed(d) => fraction.push_str(&d.to_string()),
        Denominator::Places(places) => {
            let digits = below.to_string();
            fraction.push_str(&digits);
            for place in places.iter().skip(digits.len()) {
                match place {
                    Placeholder::Zero => fraction.push('0'),
                    Placeholder::Space => fraction.push(' '),
                    Placeholder::Hash => (),
                }
            }
        }
    }
    if mixed && above == 0 {
        // A whole number: the fraction's room is kept, blank.
        fraction = " ".repeat(fraction.chars().count());
    }
    out.push_str(&fraction);
    out.push_str(&parts.suffix);
    for token in &tokens[parts.rest..] {
        out.push_str(&literal(token));
    }
    out
}

fn literal(token: &Token) -> String {
    match token {
        Token::Literal(s) => s.clone(),
        Token::Fill(c) => format!("{FILL_MARK}{c}"),
        Token::Percent => "%".into(),
        Token::Comma => ",".into(),
        Token::Point => ".".into(),
        _ => String::new(),
    }
}

const FRENCH_MONTHS: [(&str, &str); 12] = [
    ("janv.", "janvier"),
    ("févr.", "février"),
    ("mars", "mars"),
    ("avr.", "avril"),
    ("mai", "mai"),
    ("juin", "juin"),
    ("juil.", "juillet"),
    ("août", "août"),
    ("sept.", "septembre"),
    ("oct.", "octobre"),
    ("nov.", "novembre"),
    ("déc.", "décembre"),
];
const GERMAN_MONTHS: [(&str, &str); 12] = [
    ("Jan", "Januar"),
    ("Feb", "Februar"),
    ("Mär", "März"),
    ("Apr", "April"),
    ("Mai", "Mai"),
    ("Jun", "Juni"),
    ("Jul", "Juli"),
    ("Aug", "August"),
    ("Sep", "September"),
    ("Okt", "Oktober"),
    ("Nov", "November"),
    ("Dez", "Dezember"),
];
const FRENCH_DAYS: [(&str, &str); 7] = [
    ("dim.", "dimanche"),
    ("lun.", "lundi"),
    ("mar.", "mardi"),
    ("mer.", "mercredi"),
    ("jeu.", "jeudi"),
    ("ven.", "vendredi"),
    ("sam.", "samedi"),
];
const GERMAN_DAYS: [(&str, &str); 7] = [
    ("So", "Sonntag"),
    ("Mo", "Montag"),
    ("Di", "Dienstag"),
    ("Mi", "Mittwoch"),
    ("Do", "Donnerstag"),
    ("Fr", "Freitag"),
    ("Sa", "Samstag"),
];

fn month_name(locale: DateLocale, month: usize) -> (&'static str, &'static str) {
    match locale {
        DateLocale::English => (&MONTHS[month][..3], MONTHS[month]),
        DateLocale::French => FRENCH_MONTHS[month],
        DateLocale::German => GERMAN_MONTHS[month],
    }
}

fn week_day(locale: DateLocale, day: usize) -> (&'static str, &'static str) {
    match locale {
        DateLocale::English => (&WEEKDAYS[day][..3], WEEKDAYS[day]),
        DateLocale::French => FRENCH_DAYS[day],
        DateLocale::German => GERMAN_DAYS[day],
    }
}

fn date(section: &Section, serial: f64) -> Option<String> {
    let places = section.second_places();
    let m: Moment = moment(serial, places)?;
    let twelve = section
        .tokens
        .iter()
        .any(|t| matches!(t, Token::Date(DatePart::AmPm { .. })));
    let elapsed = section
        .tokens
        .iter()
        .any(|t| matches!(t, Token::Date(DatePart::Elapsed(..))));
    let mut out = String::new();
    if elapsed && m.negative {
        out.push('-');
    }
    for token in &section.tokens {
        let Token::Date(part) = token else {
            out.push_str(&match token {
                Token::General => general(serial),
                other => literal(other),
            });
            continue;
        };
        match *part {
            DatePart::Year(2) => out.push_str(&pad(i64::from(m.year.rem_euclid(100)), 2)),
            DatePart::Year(_) => out.push_str(&pad(i64::from(m.year), 4)),
            DatePart::Month(n) => {
                let (short, name) = month_name(
                    section.date_locale,
                    usize::try_from(m.month - 1).unwrap_or(0),
                );
                match n {
                    1 | 2 => out.push_str(&pad(i64::from(m.month), n)),
                    3 => out.push_str(short),
                    4 => out.push_str(name),
                    _ => out.extend(name.chars().take(1)),
                }
            }
            DatePart::Day(n) => {
                let (short, name) =
                    week_day(section.date_locale, usize::try_from(m.weekday).unwrap_or(0));
                match n {
                    1 | 2 => out.push_str(&pad(i64::from(m.day), n)),
                    3 => out.push_str(short),
                    _ => out.push_str(name),
                }
            }
            DatePart::Hour(n) => {
                let hour = if elapsed {
                    m.total_hours % 24
                } else if twelve {
                    (m.hour + 11) % 12 + 1
                } else {
                    m.hour
                };
                out.push_str(&pad(hour, n));
            }
            // With elapsed time, minutes and seconds are the duration's, even when negative.
            DatePart::Minute(n) if elapsed => out.push_str(&pad(m.total_minutes % 60, n)),
            DatePart::Second(n) if elapsed => out.push_str(&pad(m.total_seconds % 60, n)),
            DatePart::Minute(n) => out.push_str(&pad(m.minute, n)),
            DatePart::Second(n) => out.push_str(&pad(m.second, n)),
            DatePart::MonthOrMinute(_) => (),
            DatePart::Elapsed(unit, n) => out.push_str(&pad(
                match unit {
                    Unit::Hours => m.total_hours,
                    Unit::Minutes => m.total_minutes,
                    Unit::Seconds => m.total_seconds,
                },
                n,
            )),
            DatePart::Fraction(n) => {
                let sub = if elapsed { m.elapsed_sub } else { m.sub };
                let all = pad(sub, u8::try_from(places).unwrap_or(3));
                out.push('.');
                out.push_str(&all[..usize::from(n).min(all.len())]);
            }
            DatePart::AmPm { full, lower } => {
                let pm = m.hour >= 12;
                let word = match (full, pm) {
                    (true, false) => "AM",
                    (true, true) => "PM",
                    (false, false) => "A",
                    (false, true) => "P",
                };
                if lower {
                    out.push_str(&word.to_ascii_lowercase());
                } else {
                    out.push_str(word);
                }
            }
        }
    }
    Some(out)
}

fn pad(n: i64, width: u8) -> String {
    format!("{n:0width$}", width = usize::from(width))
}
