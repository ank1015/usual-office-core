//! Text functions. Positions and lengths count characters (Unicode scalar values), from 1.

use crate::{FormulaError as Code, NumberFormat, NumberFormatKind, Value, numfmt};

use super::super::eval::{
    Array, MAX_TEXT_RESULT, Operand, Result, TextOutput, bounded_text, count, number, numeric_text,
    text as to_text,
};
use super::{Call, Grid, array, num, val, whole};

fn txt(result: Result<String>) -> Result<Operand> {
    val(result.and_then(bounded_text))
}

pub(super) fn concatenate(c: &mut Call) -> Result<Operand> {
    let mut output = TextOutput::default();
    for grid in c.grids(0) {
        for value in grid.values(c.book) {
            output.append(&to_text(value)?)?;
        }
    }
    val(Ok(Value::Text(output.value)))
}

pub(super) fn concat(c: &mut Call) -> Result<Operand> {
    txt(Ok(c.text(0)? + &c.text(1)?))
}

pub(super) fn textjoin(c: &mut Call) -> Result<Operand> {
    let delimiter = c.text(0)?;
    let ignore_empty = c.truth(1)?;
    let mut parts = Vec::new();
    for grid in c.grids(2) {
        let values: Vec<Value> = match &grid {
            Grid::Value(value) | Grid::Cell(value) => vec![value.clone()],
            _ => grid.to_array(c.book)?.values.clone(),
        };
        for value in values {
            let part = to_text(value)?;
            if !(ignore_empty && part.is_empty()) {
                parts.push(part);
            }
        }
    }
    let mut output = TextOutput::default();
    for (i, part) in parts.iter().enumerate() {
        if i > 0 {
            output.append(&delimiter)?;
        }
        output.append(part)?;
    }
    val(Ok(Value::Text(output.value)))
}

/// A count of characters argument: negative is `#VALUE!`.
fn length(c: &Call, i: usize, default: f64) -> Result<usize> {
    let n = c.num_or(i, default)?;
    if n < 0.0 {
        return Err(Code::Value);
    }
    Ok(whole(n).unwrap_or(usize::MAX))
}

/// A position argument, from 1.
fn position(c: &Call, i: usize, default: f64) -> Result<usize> {
    let n = c.num_or(i, default)?;
    if n < 1.0 {
        return Err(Code::Value);
    }
    Ok(whole(n).unwrap_or(usize::MAX))
}

pub(super) fn left(c: &mut Call) -> Result<Operand> {
    let n = length(c, 1, 1.0)?;
    txt(Ok(c.text(0)?.chars().take(n).collect()))
}

pub(super) fn right(c: &mut Call) -> Result<Operand> {
    let n = length(c, 1, 1.0)?;
    let text = c.text(0)?;
    let len = text.chars().count();
    txt(Ok(text.chars().skip(len.saturating_sub(n)).collect()))
}

pub(super) fn mid(c: &mut Call) -> Result<Operand> {
    let start = position(c, 1, 1.0)?;
    let n = length(c, 2, 0.0)?;
    txt(Ok(c.text(0)?.chars().skip(start - 1).take(n).collect()))
}

pub(super) fn len(c: &mut Call) -> Result<Operand> {
    num(count(c.text(0)?.chars().count()))
}

pub(super) fn lower(c: &mut Call) -> Result<Operand> {
    txt(Ok(c.text(0)?.to_lowercase()))
}

pub(super) fn upper(c: &mut Call) -> Result<Operand> {
    txt(Ok(c.text(0)?.to_uppercase()))
}

pub(super) fn proper(c: &mut Call) -> Result<Operand> {
    let mut out = String::new();
    let mut after_letter = false;
    for ch in c.text(0)?.chars() {
        if after_letter {
            out.extend(ch.to_lowercase());
        } else {
            out.extend(ch.to_uppercase());
        }
        after_letter = ch.is_alphabetic();
    }
    txt(Ok(out))
}

pub(super) fn trim(c: &mut Call) -> Result<Operand> {
    txt(Ok(c
        .text(0)?
        .split(' ')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")))
}

pub(super) fn clean(c: &mut Call) -> Result<Operand> {
    txt(Ok(c.text(0)?.chars().filter(|&ch| ch >= ' ').collect()))
}

pub(super) fn substitute(c: &mut Call) -> Result<Operand> {
    let text = c.text(0)?;
    let search = c.text(1)?;
    let replacement = c.text(2)?;
    if search.is_empty() {
        return txt(Ok(text));
    }
    if !c.has(3) {
        return txt(Ok(text.replace(&search, &replacement)));
    }
    let nth = position(c, 3, 1.0)?;
    match text.match_indices(&search).nth(nth - 1) {
        Some((at, _)) => txt(Ok(format!(
            "{}{replacement}{}",
            &text[..at],
            &text[at + search.len()..]
        ))),
        None => txt(Ok(text)),
    }
}

pub(super) fn replace(c: &mut Call) -> Result<Operand> {
    let text: Vec<char> = c.text(0)?.chars().collect();
    let start = position(c, 1, 1.0)?.min(text.len() + 1) - 1;
    let n = length(c, 2, 0.0)?;
    let end = start.saturating_add(n).min(text.len());
    let mut out: String = text[..start].iter().collect();
    out.push_str(&c.text(3)?);
    out.extend(&text[end..]);
    txt(Ok(out))
}

/// Characters lowercased one for one, so that positions stay those of the original.
fn folded(text: &str) -> Vec<char> {
    text.chars()
        .map(|ch| ch.to_lowercase().next().unwrap_or(ch))
        .collect()
}

fn find_in(c: &Call, fold: bool) -> Result<Operand> {
    let (needle, haystack) = (c.text(0)?, c.text(1)?);
    let (needle, haystack): (Vec<char>, Vec<char>) = if fold {
        (folded(&needle), folded(&haystack))
    } else {
        (needle.chars().collect(), haystack.chars().collect())
    };
    let start = position(c, 2, 1.0)?;
    if start > haystack.len() + 1 {
        return Err(Code::Value);
    }
    let found = (start - 1..=haystack.len().saturating_sub(needle.len()))
        .find(|&i| haystack[i..].starts_with(&needle))
        .filter(|&i| i + needle.len() <= haystack.len());
    match found {
        Some(i) => num(count(i + 1)),
        None => Err(Code::Value),
    }
}

pub(super) fn find(c: &mut Call) -> Result<Operand> {
    find_in(c, false)
}

pub(super) fn search(c: &mut Call) -> Result<Operand> {
    find_in(c, true)
}

pub(super) fn rept(c: &mut Call) -> Result<Operand> {
    let text = c.text(0)?;
    let n = length(c, 1, 0.0)?;
    if n.saturating_mul(text.chars().count()) > MAX_TEXT_RESULT {
        return Err(Code::Value);
    }
    txt(Ok(text.repeat(n)))
}

pub(super) fn exact(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(c.text(0)? == c.text(1)?)))
}

pub(super) fn value(c: &mut Call) -> Result<Operand> {
    match c.value(0) {
        Value::Text(text) if text.trim().is_empty() => num(0.0),
        Value::Text(text) => num(numeric_text(&text)?),
        Value::Bool(_) => Err(Code::Value),
        other => num(number(&other)?),
    }
}

pub(super) fn text(c: &mut Call) -> Result<Operand> {
    let format = NumberFormat {
        kind: NumberFormatKind::Custom,
        pattern: Some(c.text(1)?),
    };
    let shown = match c.value(0) {
        Value::Bool(b) => return txt(Ok(if b { "TRUE" } else { "FALSE" }.into())),
        Value::Text(text) => match numeric_text(&text) {
            Ok(n) => numfmt::format_number(n, Some(&format)),
            Err(_) => numfmt::display(&Value::Text(text), Some(&format)),
        },
        value => numfmt::format_number(number(&value)?, Some(&format)),
    };
    txt(Ok(shown.text))
}

pub(super) fn char(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?.trunc();
    let ch = whole(n)
        .filter(|&n| n >= 1)
        .and_then(|n| u32::try_from(n).ok())
        .and_then(char::from_u32)
        .ok_or(Code::Value)?;
    txt(Ok(ch.to_string()))
}

pub(super) fn code(c: &mut Call) -> Result<Operand> {
    let first = c.text(0)?.chars().next().ok_or(Code::Value)?;
    num(f64::from(u32::from(first)))
}

pub(super) fn hyperlink(c: &mut Call) -> Result<Operand> {
    let url = c.text(0)?;
    // Only an address a link may open makes the cell a link (not `javascript:`).
    if crate::objects::check_url(&url).is_ok() {
        *c.link = Some(url.clone());
    }
    if c.has(1) {
        return val(Ok(c.value(1)));
    }
    txt(Ok(url))
}

pub(super) fn split(c: &mut Call) -> Result<Operand> {
    let text = c.text(0)?;
    let delimiter = c.text(1)?;
    let by_each = c.truth_or(2, true)?;
    let remove_empty = c.truth_or(3, true)?;
    if delimiter.is_empty() {
        return Err(Code::Value);
    }
    let parts: Vec<&str> = if by_each {
        text.split(|ch| delimiter.contains(ch)).collect()
    } else {
        text.split(delimiter.as_str()).collect()
    };
    let values: Vec<Value> = parts
        .into_iter()
        .filter(|part| !(remove_empty && part.is_empty()))
        .map(|part| match Value::parse(part) {
            Some(value @ (Value::Number(_) | Value::Bool(_))) => value,
            Some(_) => Value::Text(part.to_owned()),
            None => Value::Empty,
        })
        .collect();
    if values.is_empty() {
        return Err(Code::Value);
    }
    Ok(array(Array::new(1, values.len(), values)?))
}

fn delimiter_length(input: &str, delimiter: &str, fold: bool) -> Option<usize> {
    if !fold {
        return input.starts_with(delimiter).then_some(delimiter.len());
    }
    let mut chars = input.chars();
    for expected in delimiter.chars() {
        if !chars.next()?.to_lowercase().eq(expected.to_lowercase()) {
            return None;
        }
    }
    Some(input.len() - chars.as_str().len())
}

fn relative_text(c: &Call, after: bool) -> Result<Operand> {
    let source = c.text(0)?;
    let delimiter = c.text(1)?;
    let instance = if matches!(c.args.get(2), None | Some(Operand::Value(Value::Empty))) {
        1.0
    } else {
        c.num(2)?.trunc()
    };
    if instance == 0.0 || (!source.is_empty() && instance.abs() > count(source.chars().count())) {
        return Err(Code::Value);
    }
    let fold = c.truth_or(3, false)?;
    let end = c.truth_or(4, false)?;
    let mut matches = Vec::new();
    if delimiter.is_empty() {
        let at = if instance > 0.0 { 0 } else { source.len() };
        matches.push((at, at));
    } else {
        let mut pos = 0;
        while pos < source.len() {
            let rest = &source[pos..];
            if let Some(len) = delimiter_length(rest, &delimiter, fold) {
                matches.push((pos, pos + len));
                pos += len;
            } else {
                pos += rest.chars().next().expect("nonempty").len_utf8();
            }
        }
    }
    if instance < 0.0 {
        matches.reverse();
    }
    if end {
        let pos = if instance > 0.0 { source.len() } else { 0 };
        matches.push((pos, pos));
    }
    let index = whole(instance.abs()).ok_or(Code::Value)? - 1;
    match matches.get(index) {
        Some(&(left, right)) => txt(Ok(if after {
            &source[right..]
        } else {
            &source[..left]
        }
        .to_owned())),
        None => c.args.get(5).cloned().ok_or(Code::NotAvailable),
    }
}
pub(super) fn textafter(c: &mut Call) -> Result<Operand> {
    relative_text(c, true)
}
pub(super) fn textbefore(c: &mut Call) -> Result<Operand> {
    relative_text(c, false)
}

pub(super) fn textsplit(c: &mut Call) -> Result<Operand> {
    let source = c.text(0)?;
    let ignore = c.truth_or(3, false)?;
    let fold = c.truth_or(4, false)?;
    let mut delimiters = Vec::new();
    for i in [2, 1] {
        if matches!(c.args.get(i), None | Some(Operand::Value(Value::Empty))) {
            continue;
        }
        for v in c.grid(i).values(c.book) {
            let d = to_text(v)?;
            if d.is_empty() {
                return Err(Code::Value);
            }
            delimiters.push((d, i == 2));
        }
    }
    if delimiters.is_empty() {
        return Err(Code::Value);
    }
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let (mut start, mut pos) = (0, 0);
    while pos < source.len() {
        let rest = &source[pos..];
        if let Some((len, vertical)) = delimiters
            .iter()
            .find_map(|(d, v)| delimiter_length(rest, d, fold).map(|len| (len, *v)))
        {
            if !ignore || start < pos {
                row.push(Value::Text(source[start..pos].into()));
            }
            if vertical && (!ignore || !row.is_empty()) {
                rows.push(std::mem::take(&mut row));
            }
            pos += len;
            start = pos;
        } else {
            pos += rest.chars().next().expect("nonempty").len_utf8();
        }
    }
    if !ignore || start < pos {
        row.push(Value::Text(source[start..].into()));
    }
    if !row.is_empty() {
        rows.push(row);
    }
    let width = rows.iter().map(Vec::len).max().ok_or(Code::Calc)?;
    let height = rows.len();
    if width.saturating_mul(height) > super::super::eval::MAX_ARRAY {
        return Err(Code::Number);
    }
    let padding = if c.has(5) {
        c.value(5)
    } else {
        Value::Error(Code::NotAvailable)
    };
    let values = rows
        .into_iter()
        .flat_map(|mut row| {
            row.resize(width, padding.clone());
            row
        })
        .collect();
    Ok(array(Array::new(height, width, values)?))
}

fn formatted_decimal(c: &Call, currency: bool) -> Result<Operand> {
    let digits = c.num_or(1, 2.0)?.trunc();
    if digits > 127.0 {
        return Err(Code::Value);
    }
    let rounded = super::math::round_decimal(c.num(0)?, digits, super::math::Rounding::Half)?;
    let precision = whole(digits.max(0.0)).unwrap_or(0);
    let text = format!("{:.*}", precision, rounded.abs());
    let (integer, fraction) = text.split_once('.').unwrap_or((&text, ""));
    let commas = currency || !c.truth_or(2, false)?;
    let mut styled = String::new();
    if rounded < 0.0 {
        styled.push(if currency { '(' } else { '-' });
    }
    if currency {
        styled.push('$');
    }
    for (i, ch) in integer.chars().enumerate() {
        if commas && i > 0 && (integer.len() - i).is_multiple_of(3) {
            styled.push(',');
        }
        styled.push(ch);
    }
    if !fraction.is_empty() {
        styled.push('.');
        styled.push_str(fraction);
    }
    if rounded < 0.0 && currency {
        styled.push(')');
    }
    txt(Ok(styled))
}
pub(super) fn fixed(c: &mut Call) -> Result<Operand> {
    formatted_decimal(c, false)
}
pub(super) fn dollar(c: &mut Call) -> Result<Operand> {
    formatted_decimal(c, true)
}
pub(super) fn numbervalue(c: &mut Call) -> Result<Operand> {
    let input = c.text(0)?;
    let separator = |i, default| -> Result<Option<char>> {
        if c.has(i) {
            Ok(c.text(i)?.chars().next())
        } else {
            Ok(Some(default))
        }
    };
    let dec = separator(1, '.')?;
    let group = separator(2, ',')?;
    if dec == group && dec.is_some() {
        return Err(Code::Value);
    }
    let mut normalized = String::new();
    let mut point = false;
    let mut percent = 0;
    for ch in input.chars().filter(|c| !c.is_whitespace()) {
        if ch == '%' {
            percent += 1;
            continue;
        }
        if percent > 0 {
            return Err(Code::Value);
        }
        if Some(ch) == dec {
            if point {
                return Err(Code::Value);
            }
            point = true;
            normalized.push('.');
        } else if Some(ch) == group {
            if point {
                return Err(Code::Value);
            }
        } else if ch == '.' {
            return Err(Code::Value);
        } else {
            normalized.push(ch);
        }
    }
    let n = if normalized.is_empty() {
        0.0
    } else {
        normalized.parse::<f64>().map_err(|_| Code::Value)?
    };
    num(n * 0.01_f64.powi(percent))
}
fn rendered(value: Value, strict: bool) -> Result<String> {
    match value {
        Value::Text(s) if strict => Ok(format!("\"{}\"", s.replace('"', "\"\""))),
        Value::Error(e) => Ok(numfmt::error_code(e).to_owned()),
        v => to_text(v),
    }
}
fn strict(c: &Call) -> Result<bool> {
    match c.num_or(1, 0.0)? {
        0.0 => Ok(false),
        1.0 => Ok(true),
        _ => Err(Code::Value),
    }
}
pub(super) fn valuetotext(c: &mut Call) -> Result<Operand> {
    txt(rendered(c.value(0), strict(c)?))
}
pub(super) fn arraytotext(c: &mut Call) -> Result<Operand> {
    let strict = strict(c)?;
    let a = c.grid(0).to_array(c.book)?;
    let mut out = TextOutput::default();
    if strict {
        out.append("{")?;
    }
    for (i, v) in a.values.iter().enumerate() {
        if i != 0 {
            out.append(if !strict {
                ", "
            } else if i % a.cols == 0 {
                ";"
            } else {
                ","
            })?;
        }
        out.append(&rendered(v.clone(), strict)?)?;
    }
    if strict {
        out.append("}")?;
    }
    Ok(Operand::Value(Value::Text(out.value)))
}

const KANA: &str = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜";
const VOICED: &str = "ガギグゲゴザジズゼゾダヂヅデドバビブベボヴヷヺ";
const VOICE_BASE: &str = "カキクケコサシスセソタチツテトハヒフヘホウワヲ";
fn kana_index(chars: &str, ch: char) -> Option<usize> {
    chars.chars().position(|c| c == ch)
}
fn kana_at(chars: &str, index: usize) -> char {
    chars.chars().nth(index).expect("paired kana tables")
}
fn half_kana(ch: char) -> Option<char> {
    char::from_u32(0xff61 + u32::try_from(kana_index(KANA, ch)?).ok()?)
}
pub(super) fn asc(c: &mut Call) -> Result<Operand> {
    let mut out = String::new();
    for ch in c.text(0)?.chars() {
        match ch {
            '！'..='～' => out.push(char::from_u32(u32::from(ch) - 0xfee0).unwrap()),
            '　' => out.push(' '),
            _ => {
                if let Some(h) = half_kana(ch) {
                    out.push(h);
                } else if let Some(i) = kana_index(VOICED, ch) {
                    out.push(half_kana(kana_at(VOICE_BASE, i)).unwrap());
                    out.push('ﾞ');
                } else if let Some(i) = kana_index("パピプペポ", ch) {
                    out.push(half_kana(kana_at("ハヒフヘホ", i)).unwrap());
                    out.push('ﾟ');
                } else {
                    out.push(ch);
                }
            }
        }
    }
    txt(Ok(out))
}
pub(super) fn dbcs(c: &mut Call) -> Result<Operand> {
    let text = c.text(0)?;
    let mut chars = text.chars().peekable();
    let mut out = String::new();
    while let Some(ch) = chars.next() {
        let full = match ch {
            ' '..='~' => {
                if ch == ' ' {
                    '　'
                } else {
                    char::from_u32(u32::from(ch) + 0xfee0).unwrap()
                }
            }
            '｡'..='ﾟ' => {
                let base = kana_at(KANA, usize::try_from(u32::from(ch) - 0xff61).unwrap());
                let voiced = match chars.peek() {
                    Some('ﾞ') => kana_index(VOICE_BASE, base).map(|i| kana_at(VOICED, i)),
                    Some('ﾟ') => kana_index("ハヒフヘホ", base).map(|i| kana_at("パピプペポ", i)),
                    _ => None,
                };
                if let Some(v) = voiced {
                    chars.next();
                    v
                } else {
                    base
                }
            }
            _ => ch,
        };
        out.push(full);
    }
    txt(Ok(out))
}
fn thai_integer(n: u64, leading: bool, out: &mut String) {
    const DIGITS: [&str; 10] = [
        "ศูนย์",
        "หนึ่ง",
        "สอง",
        "สาม",
        "สี่",
        "ห้า",
        "หก",
        "เจ็ด",
        "แปด",
        "เก้า",
    ];
    if n >= 1_000_000 {
        thai_integer(n / 1_000_000, leading, out);
        out.push_str("ล้าน");
    }
    let value = n % 1_000_000;
    for (power, unit) in [
        (100_000, "แสน"),
        (10_000, "หมื่น"),
        (1000, "พัน"),
        (100, "ร้อย"),
        (10, "สิบ"),
        (1, ""),
    ] {
        let digit = usize::try_from(value / power % 10).unwrap();
        if digit == 0 {
            continue;
        }
        match (power, digit) {
            (10, 1) => {}
            (10, 2) => out.push_str("ยี่"),
            (1, 1) if n > 1 || !leading => out.push_str("เอ็ด"),
            _ => out.push_str(DIGITS[digit]),
        }
        out.push_str(unit);
    }
}
pub(super) fn bahttext(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?;
    let cents = super::math::round_decimal(n.abs() * 100.0, 0.0, super::math::Rounding::Half)?;
    if cents > 9e18 {
        return Err(Code::Number);
    }
    let cents = u64::try_from(cents as i64).map_err(|_| Code::Number)?;
    let mut text = String::new();
    if n < 0.0 && cents > 0 {
        text.push_str("ลบ");
    }
    if cents == 0 {
        text.push_str("ศูนย์");
    }
    if cents >= 100 || cents == 0 {
        thai_integer(cents / 100, true, &mut text);
        text.push_str("บาท");
    }
    if cents % 100 == 0 {
        text.push_str("ถ้วน");
    } else {
        thai_integer(cents % 100, true, &mut text);
        text.push_str("สตางค์");
    }
    txt(Ok(text))
}
