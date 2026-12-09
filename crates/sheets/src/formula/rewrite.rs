//! Rewriting the references in a formula's text, by their token spans: when rows, columns or
//! cells move (a structural change), and when a formula is copied elsewhere (translation).
//!
//! References are found from the tokens, not the parsed formula, so that a formula that does
//! not parse (`=A1+`) still has its references kept pointing at the same cells. What counts as
//! a reference is what the parser takes for one.

use std::ops::Range;

use crate::structure::Move;
use crate::{CellRef, MAX_COLS, MAX_ROWS, Range as CellRange};

use super::parse::{Kind, Token, tokenize};

/// One coordinate of a reference as written: zero-based, and whether it has a `$`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Coord {
    index: u32,
    fixed: bool,
}

/// A reference's endpoint as written: a cell has both coordinates, a whole column (`A`) only
/// `col` and a whole row (`3`) only `row`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Endpoint {
    col: Option<Coord>,
    row: Option<Coord>,
}

impl Endpoint {
    fn is_cell(self) -> bool {
        self.col.is_some() && self.row.is_some()
    }

    fn transpose(self) -> Self {
        Self {
            col: self.row,
            row: self.col,
        }
    }

    fn write_into(self, out: &mut String) {
        use std::fmt::Write;
        if let Some(col) = self.col {
            if col.fixed {
                out.push('$');
            }
            let mut n = col.index + 1;
            let mut buf = [0u8; 4];
            let mut len = 0;
            while n > 0 {
                let rem = ((n - 1) % 26) as u8;
                buf[len] = b'A' + rem;
                len += 1;
                n = (n - 1) / 26;
            }
            for &b in buf[..len].iter().rev() {
                out.push(char::from(b));
            }
        }
        if let Some(row) = self.row {
            if row.fixed {
                out.push('$');
            }
            let _ = write!(out, "{}", row.index + 1);
        }
    }

    #[cfg(test)]
    fn write(self) -> String {
        let mut text = String::new();
        self.write_into(&mut text);
        text
    }
}

/// A reference as written: one cell, or a range from `first` to `last`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Reference {
    first: Endpoint,
    last: Option<Endpoint>,
}

impl Reference {
    fn transpose(self) -> Self {
        Self {
            first: self.first.transpose(),
            last: self.last.map(Endpoint::transpose),
        }
    }
}

enum Rewrite {
    Keep,
    Move(Reference),
    Rebind(Reference, String),
    /// The reference is to cells that are no longer there: it becomes `#REF!`.
    Invalid,
}

fn digits(text: &str) -> usize {
    text.bytes().take_while(u8::is_ascii_digit).count()
}

/// An endpoint as written: one inside the grid, or one past its limits (`A0`, `XFE1`), which is
/// left as it is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Written {
    Inside(Endpoint),
    Past,
}

impl Written {
    fn inside(self) -> Option<Endpoint> {
        match self {
            Self::Inside(end) => Some(end),
            Self::Past => None,
        }
    }
}

/// An endpoint, read as the parser reads one: `None` when the text is not one.
fn endpoint(text: &str) -> Option<Written> {
    let (first_fixed, text) = match text.strip_prefix('$') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let split = text.bytes().take_while(u8::is_ascii_alphabetic).count();
    let (letters, tail) = text.split_at(split);
    let (row_fixed, row) = if letters.is_empty() {
        (first_fixed, tail)
    } else {
        match tail.strip_prefix('$') {
            Some(rest) => (true, rest),
            None => (false, tail),
        }
    };
    let col = (!letters.is_empty()).then(|| {
        let number = letters.bytes().fold(0u32, |n, c| {
            n.saturating_mul(26)
                .saturating_add(u32::from(c.to_ascii_uppercase() - b'A' + 1))
        });
        (1..=MAX_COLS).contains(&number).then(|| Coord {
            index: number - 1,
            fixed: first_fixed,
        })
    });
    if !row.is_empty() && digits(row) == row.len() {
        let number: u32 = row.parse().unwrap_or(u32::MAX);
        let row = (1..=MAX_ROWS).contains(&number).then(|| Coord {
            index: number - 1,
            fixed: row_fixed,
        });
        return Some(match (col, row) {
            (None, Some(row)) => Written::Inside(Endpoint {
                col: None,
                row: Some(row),
            }),
            (Some(Some(col)), Some(row)) => Written::Inside(Endpoint {
                col: Some(col),
                row: Some(row),
            }),
            _ => Written::Past,
        });
    }
    if !letters.is_empty() && tail.is_empty() {
        return Some(col.flatten().map_or(Written::Past, |col| {
            Written::Inside(Endpoint {
                col: Some(col),
                row: None,
            })
        }));
    }
    None
}

/// A reference found in a formula's text.
struct Found {
    /// From the sheet qualifier, if any, to the last endpoint.
    span: Range<usize>,
    /// The sheet's name as written, unquoted and in lower case; `None` for the formula's own.
    sheet: Option<String>,
    first: (Range<usize>, Written),
    last: Option<(Range<usize>, Written)>,
}

fn is_endpoint_token(token: Option<&Token>) -> bool {
    token.is_some_and(|t| matches!(t.kind, Kind::Word | Kind::Number))
}

fn compatible(first: Written, last: Written) -> bool {
    // A whole row to a whole column is not a range (the parser refuses it).
    !matches!(
        (first, last),
        (Written::Inside(a), Written::Inside(b)) if (a.col.is_none() && b.row.is_none()) || (a.row.is_none() && b.col.is_none())
    )
}

fn references(input: &str, tokens: &[Token]) -> Vec<Found> {
    let mut found = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let token = &tokens[i];
        let text = &input[token.span.clone()];
        match token.kind {
            Kind::SheetName | Kind::QuotedSheet => {
                let qualified = tokens.get(i + 1).is_some_and(|t| t.kind == Kind::Bang)
                    && is_endpoint_token(tokens.get(i + 2));
                if !qualified {
                    i += 1;
                    continue;
                }
                let sheet = if token.kind == Kind::QuotedSheet {
                    text[1..text.len() - 1].replace("''", "'")
                } else {
                    text.to_owned()
                }
                .to_lowercase();
                let first_token = &tokens[i + 2];
                let Some(first) = endpoint(&input[first_token.span.clone()]) else {
                    i += 3;
                    continue;
                };
                let range = tokens.get(i + 3).is_some_and(|t| t.kind == Kind::Colon)
                    && is_endpoint_token(tokens.get(i + 4));
                if range {
                    let last_token = &tokens[i + 4];
                    if let Some(last) = endpoint(&input[last_token.span.clone()])
                        && compatible(first, last)
                    {
                        found.push(Found {
                            span: token.span.start..last_token.span.end,
                            sheet: Some(sheet),
                            first: (first_token.span.clone(), first),
                            last: Some((last_token.span.clone(), last)),
                        });
                    }
                    i += 5;
                } else {
                    if first.inside().is_none_or(Endpoint::is_cell) {
                        found.push(Found {
                            span: token.span.start..first_token.span.end,
                            sheet: Some(sheet),
                            first: (first_token.span.clone(), first),
                            last: None,
                        });
                    }
                    i += 3;
                }
            }
            Kind::Word | Kind::Number
                if tokens.get(i + 1).is_some_and(|t| t.kind == Kind::Colon)
                    && is_endpoint_token(tokens.get(i + 2)) =>
            {
                let last_token = &tokens[i + 2];
                if let (Some(first), Some(last)) =
                    (endpoint(text), endpoint(&input[last_token.span.clone()]))
                    && compatible(first, last)
                {
                    found.push(Found {
                        span: token.span.start..last_token.span.end,
                        sheet: None,
                        first: (token.span.clone(), first),
                        last: Some((last_token.span.clone(), last)),
                    });
                }
                i += 3;
            }
            Kind::Word if !tokens.get(i + 1).is_some_and(|t| t.kind == Kind::Open) => {
                if let Some(first) = endpoint(text)
                    && first.inside().is_none_or(Endpoint::is_cell)
                {
                    found.push(Found {
                        span: token.span.clone(),
                        sheet: None,
                        first: (token.span.clone(), first),
                        last: None,
                    });
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    found
}

/// Rewrites each reference in a formula as `edit` says, given the sheet it names (`None` for
/// the formula's own) and the reference. `None` when nothing changed, or the input is not a
/// formula.
fn rewrite(
    input: &str,
    mut edit: impl FnMut(Option<&str>, Reference) -> Rewrite,
) -> Option<String> {
    if !input.starts_with('=') {
        return None;
    }
    let tokens = tokenize(input)?;
    let mut output = String::new();
    let mut start = 0;
    for found in references(input, &tokens) {
        let Some(first) = found.first.1.inside() else {
            continue;
        };
        let last = match &found.last {
            Some((span, end)) => match end.inside() {
                Some(end) => Some((span.clone(), end)),
                None => continue,
            },
            None => None,
        };
        let reference = Reference {
            first,
            last: last.as_ref().map(|&(_, end)| end),
        };
        match edit(found.sheet.as_deref(), reference) {
            Rewrite::Keep => {}
            Rewrite::Move(moved) if moved == reference => {}
            edit @ (Rewrite::Move(_) | Rewrite::Rebind(_, _)) => {
                let moved = match edit {
                    Rewrite::Move(moved) => {
                        output.push_str(&input[start..found.first.0.start]);
                        moved
                    }
                    Rewrite::Rebind(moved, qualifier) => {
                        output.push_str(&input[start..found.span.start]);
                        output.push_str(&qualifier);
                        moved
                    }
                    _ => unreachable!(),
                };
                moved.first.write_into(&mut output);
                start = found.first.0.end;
                if let (Some((span, _)), Some(end)) = (last, moved.last) {
                    output.push_str(&input[start..span.start]);
                    end.write_into(&mut output);
                    start = span.end;
                }
            }
            Rewrite::Invalid => {
                output.push_str(&input[start..found.span.start]);
                output.push_str("#REF!");
                start = found.span.end;
            }
        }
    }
    if start == 0 {
        return None;
    }
    output.push_str(&input[start..]);
    Some(output)
}

pub(crate) fn removed_sheet(input: &str, name: &str, local: bool) -> Option<String> {
    let name = name.to_lowercase();
    rewrite(input, |sheet, _| {
        if sheet.map_or(local, |sheet| sheet == name) {
            Rewrite::Invalid
        } else {
            Rewrite::Keep
        }
    })
}

/// A formula's input as it is after `change` on a sheet: `refers` says whether a reference
/// naming a sheet (`None` for the formula's own) is to the changed one. `None` when the input
/// does not change.
pub(crate) fn moved_input(
    input: &str,
    change: Move,
    refers: impl Fn(Option<&str>) -> bool,
) -> Option<String> {
    rewrite(input, |sheet, reference| {
        if refers(sheet) {
            moved(reference, change)
        } else {
            Rewrite::Keep
        }
    })
}

/// A cell move translates contained references, and rebinds local references when
/// their formula or the reference's target crosses a sheet boundary.
pub(crate) fn retarget_moved_input(
    input: &str,
    placements: &[(CellRange, CellRef)],
    source_name: &str,
    target_name: &str,
    local_before: bool,
    local_after: bool,
) -> Option<String> {
    let source_lower = source_name.to_lowercase();
    let same_sheet = source_name == target_name;
    let qualify = |name: &str| format!("'{}'!", name.replace('\'', "''"));
    rewrite(input, |sheet, reference| {
        let refers_to_source = sheet.map_or(local_before, |name| name == source_lower);
        if !refers_to_source {
            return Rewrite::Keep;
        }
        let first = reference.first;
        let last = reference.last.unwrap_or(first);
        let bounds = |a: Option<Coord>, b: Option<Coord>, limit: u32| {
            let a = a.map_or(0, |coord| coord.index);
            let b = b.map_or(limit - 1, |coord| coord.index);
            (a.min(b), a.max(b))
        };
        let (start_row, end_row) = bounds(first.row, last.row, MAX_ROWS);
        let (start_col, end_col) = bounds(first.col, last.col, MAX_COLS);
        let range = CellRange {
            start_row,
            start_col,
            end_row,
            end_col,
        };
        if let Some(&(from, to)) = placements.iter().find(|(from, _)| from.contains(range)) {
            let shift = |end: Endpoint| Endpoint {
                row: end.row.map(|row| Coord {
                    index: to.row + row.index - from.start_row,
                    ..row
                }),
                col: end.col.map(|col| Coord {
                    index: to.col + col.index - from.start_col,
                    ..col
                }),
            };
            let moved = Reference {
                first: shift(first),
                last: reference.last.map(shift),
            };
            if !same_sheet && (sheet.is_some() || !local_after) {
                return Rewrite::Rebind(moved, qualify(target_name));
            }
            return Rewrite::Move(moved);
        }
        if !same_sheet && sheet.is_none() && local_after {
            return Rewrite::Rebind(reference, qualify(source_name));
        }
        Rewrite::Keep
    })
}

/// Transposes relative formula offsets between a source formula cell and its destination.
pub fn transpose_formula(input: &str, from: CellRef, to: CellRef) -> String {
    let transpose = |end: Endpoint| -> Result<Endpoint, ()> {
        let project = |coord: Option<Coord>, origin: u32, dest: u32, limit: u32| match coord {
            None => Ok(None),
            Some(coord) if coord.fixed => Ok(Some(coord)),
            Some(coord) => {
                let index = i64::from(dest) + i64::from(coord.index) - i64::from(origin);
                if (0..i64::from(limit)).contains(&index) {
                    Ok(Some(Coord {
                        index: u32::try_from(index).map_err(|_| ())?,
                        ..coord
                    }))
                } else {
                    Err(())
                }
            }
        };
        let mixed = end
            .row
            .zip(end.col)
            .is_some_and(|(row, col)| row.fixed != col.fixed);
        let (row, col, origin_row, origin_col) =
            if mixed || end.row.or(end.col).is_some_and(|c| c.fixed) {
                (end.row, end.col, from.row, from.col)
            } else {
                (end.col, end.row, from.col, from.row)
            };
        Ok(Endpoint {
            row: project(row, origin_row, to.row, MAX_ROWS)?,
            col: project(col, origin_col, to.col, MAX_COLS)?,
        })
    };
    rewrite(input, |_, reference| {
        match (
            transpose(reference.first),
            reference.last.map(transpose).transpose(),
        ) {
            (Ok(first), Ok(last)) => Rewrite::Move(Reference { first, last }),
            _ => Rewrite::Invalid,
        }
    })
    .unwrap_or_else(|| input.to_owned())
}

/// Where a reference goes when rows (or, transposed, columns) move. Rows are worked on here;
/// columns are rows of the transposed reference.
fn moved(reference: Reference, change: Move) -> Rewrite {
    let reference = if change.columns {
        reference.transpose()
    } else {
        reference
    };
    let (limit, cross_limit) = if change.columns {
        (MAX_COLS, MAX_ROWS)
    } else {
        (MAX_ROWS, MAX_COLS)
    };
    let within_band = |lo: u32, hi: u32| {
        change
            .band
            .is_none_or(|(start, end)| start <= lo && hi <= end)
    };
    let result = match reference.last {
        None => {
            let (Some(row), Some(col)) = (reference.first.row, reference.first.col) else {
                return Rewrite::Keep;
            };
            if !within_band(col.index, col.index) {
                return Rewrite::Keep;
            }
            match change.shift.index(row.index) {
                Some(index) if index < limit => Reference {
                    first: Endpoint {
                        row: Some(Coord { index, ..row }),
                        ..reference.first
                    },
                    last: None,
                },
                _ => return Rewrite::Invalid,
            }
        }
        Some(last) => {
            let first = reference.first;
            // An omitted coordinate reaches the sheet's edge: the first endpoint's the top (or
            // left), the last's the bottom (or right).
            let (lo, hi) = match (first.col, last.col) {
                (Some(a), Some(b)) => (a.index.min(b.index), a.index.max(b.index)),
                (Some(a), None) => (a.index, cross_limit - 1),
                (None, Some(b)) => (0, b.index),
                (None, None) => (0, cross_limit - 1),
            };
            if !within_band(lo, hi) {
                return Rewrite::Keep;
            }
            let first_is_top = match (first.row, last.row) {
                (Some(a), Some(b)) => a.index <= b.index,
                (None, None) => return Rewrite::Keep,
                _ => true,
            };
            let index = |end: Endpoint, edge: u32| end.row.map_or(edge, |row| row.index);
            let (top, bottom) = if first_is_top {
                (index(first, 0), index(last, limit - 1))
            } else {
                (index(last, 0), index(first, limit - 1))
            };
            let Some((top, bottom)) = change.shift.span(top, bottom) else {
                return Rewrite::Invalid;
            };
            if top >= limit {
                return Rewrite::Invalid;
            }
            let bottom = bottom.min(limit - 1);
            let place = |end: Endpoint, index: u32| Endpoint {
                row: end.row.map(|row| Coord { index, ..row }),
                ..end
            };
            if first_is_top {
                Reference {
                    first: place(first, top),
                    last: Some(place(last, bottom)),
                }
            } else {
                Reference {
                    first: place(first, bottom),
                    last: Some(place(last, top)),
                }
            }
        }
    };
    Rewrite::Move(if change.columns {
        result.transpose()
    } else {
        result
    })
}

/// A formula copied `rows` down and `cols` right (negative: up, left): its relative references
/// move by as much, its `$` coordinates stay, and a reference moved off the sheet becomes
/// `#REF!`. Any other input comes back as it is.
pub fn translate_formula(input: &str, rows: i64, cols: i64) -> String {
    translated(input, rows, cols, false)
}

/// Moves local references with a sorted row or column. Range endpoints stop at the grid edge.
pub(crate) fn translate_sorted(input: &str, rows: i64, cols: i64, local_sheet: &str) -> String {
    let local_sheet = local_sheet.to_lowercase();
    rewrite(input, |sheet, reference| {
        if sheet.is_some_and(|name| name != local_sheet) {
            return Rewrite::Keep;
        }
        let shift = |coord: Coord, by: i64, limit: u32| {
            let index = i64::from(coord.index) + if coord.fixed { 0 } else { by };
            let index = if reference.last.is_some() {
                index.clamp(0, i64::from(limit - 1))
            } else if !(0..i64::from(limit)).contains(&index) {
                return Err(());
            } else {
                index
            };
            Ok(Coord {
                index: u32::try_from(index).map_err(|_| ())?,
                ..coord
            })
        };
        let translate = |end: Endpoint| -> Result<Endpoint, ()> {
            Ok(Endpoint {
                col: end.col.map(|col| shift(col, cols, MAX_COLS)).transpose()?,
                row: end.row.map(|row| shift(row, rows, MAX_ROWS)).transpose()?,
            })
        };
        match (
            translate(reference.first),
            reference.last.map(translate).transpose(),
        ) {
            (Ok(first), Ok(last)) => Rewrite::Move(Reference { first, last }),
            _ => Rewrite::Invalid,
        }
    })
    .unwrap_or_else(|| input.to_owned())
}

/// As [`translate_formula`], but a reference moved past the sheet's edge comes in from the
/// other one, as Excel reads a relative name's references from another cell.
pub(crate) fn translate_wrapping(input: &str, rows: i64, cols: i64) -> String {
    translated(input, rows, cols, true)
}

fn translated(input: &str, rows: i64, cols: i64, wrap: bool) -> String {
    let shift = |coord: Option<Coord>, by: i64, limit: u32| -> Result<Option<Coord>, ()> {
        let Some(coord) = coord else { return Ok(None) };
        if coord.fixed {
            return Ok(Some(coord));
        }
        let index = i64::from(coord.index) + by;
        let index = if wrap {
            index.rem_euclid(i64::from(limit))
        } else {
            index
        };
        if (0..i64::from(limit)).contains(&index) {
            Ok(Some(Coord {
                index: u32::try_from(index).map_err(|_| ())?,
                fixed: false,
            }))
        } else {
            Err(())
        }
    };
    let translate = |end: Endpoint| -> Result<Endpoint, ()> {
        Ok(Endpoint {
            col: shift(end.col, cols, MAX_COLS)?,
            row: shift(end.row, rows, MAX_ROWS)?,
        })
    };
    rewrite(input, |_, reference| {
        let first = translate(reference.first);
        let last = reference.last.map(translate).transpose();
        match (first, last) {
            (Ok(first), Ok(last)) => Rewrite::Move(Reference { first, last }),
            _ => Rewrite::Invalid,
        }
    })
    .unwrap_or_else(|| input.to_owned())
}

/// Whether two formulas differ in their references alone: a cell or range reference, a sheet
/// qualifier, a table's structured reference, a data link, or the `#REF!` one of them became.
/// What renaming a sheet or table, or moving cells, does to a formula that refers to them
/// (CHANGE-ENV-003). Inputs that are not formulas, or do not read, must be the same.
pub(crate) fn same_but_references(a: &str, b: &str) -> bool {
    a == b || matches!((outside_references(a), outside_references(b)), (Some(a), Some(b)) if a == b)
}

/// A formula's text between its references, in order.
fn outside_references(input: &str) -> Option<Vec<&str>> {
    if !input.starts_with('=') {
        return None;
    }
    let tokens = tokenize(input)?;
    // A reference past the grid (`TRUE`, a name such as `Total`) is never rewritten.
    let mut spans: Vec<Range<usize>> = references(input, &tokens)
        .into_iter()
        .filter(|found| {
            found.first.1.inside().is_some()
                && found
                    .last
                    .as_ref()
                    .is_none_or(|(_, end)| end.inside().is_some())
        })
        .map(|found| found.span)
        .collect();
    for (i, token) in tokens.iter().enumerate() {
        let text = &input[token.span.clone()];
        match token.kind {
            Kind::Structured | Kind::Link => spans.push(token.span.clone()),
            Kind::Error if text.eq_ignore_ascii_case("#REF!") => spans.push(token.span.clone()),
            Kind::SheetName | Kind::QuotedSheet => {
                if let Some(bang) = tokens.get(i + 1).filter(|t| t.kind == Kind::Bang) {
                    spans.push(token.span.start..bang.span.end);
                }
            }
            _ => {}
        }
    }
    usual_ooxml::sort::sort_by_key(&mut spans, |span| (span.start, span.end));
    // Overlapping spans, or spans apart by a colon alone (`A1:#REF!`), are one reference.
    let mut merged: Vec<Range<usize>> = Vec::new();
    for span in spans {
        if let Some(last) = merged.last_mut()
            && (span.start <= last.end || input[last.end..span.start].trim() == ":")
        {
            last.end = last.end.max(span.end);
        } else {
            merged.push(span);
        }
    }
    let mut outside = Vec::new();
    let mut end = 0;
    for span in merged {
        outside.push(&input[end..span.start]);
        end = span.end;
    }
    outside.push(&input[end..]);
    Some(outside)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formulas_that_differ_in_references_alone() {
        for (a, b) in [
            ("=Sheet2!A5+SUM(Sheet2!A1:A9)", "=Other!A5+SUM(Other!A1:A9)"),
            (
                "=Sheet2!A5+SUM(Sheet2!A1:A9)",
                "='My sheet'!A7+SUM('My sheet'!A1:A11)",
            ),
            ("=Sheet2!A5+SUM(Sheet2!A1:A9)", "=#REF!+SUM(#REF!)"),
            ("=SUM(Fruit[Column1])", "=SUM(Veg[Column1])"),
            ("=Sheet2!Total*2", "=Other!Total*2"),
            ("=A1:B2", "=#REF!"),
            ("=3:3", "=4:4"),
            ("=A1+", "=B1+"),
        ] {
            assert!(same_but_references(a, b), "{a} and {b}");
            assert!(same_but_references(b, a), "{b} and {a}");
        }
        for (a, b) in [
            ("=A1", "=A1+1"),
            ("=SUM(A1)", "=AVERAGE(A1)"),
            ("=Sheet2!Total", "=Sheet2!Other"),
            ("=TRUE", "=FALSE"),
            ("=Total", "=Other"),
            ("=A1", "A1"),
            ("text", "other"),
            ("=\"Sheet2\"", "=\"Other\""),
        ] {
            assert!(!same_but_references(a, b), "{a} and {b}");
        }
    }

    #[test]
    fn endpoints_keep_their_dollars() {
        for text in [
            "A1",
            "$A1",
            "A$1",
            "$A$1",
            "XFD1048576",
            "B",
            "$B",
            "3",
            "$3",
        ] {
            let end = endpoint(text).unwrap().inside().unwrap();
            assert_eq!(end.write(), text);
        }
        assert_eq!(endpoint("a1").unwrap().inside().unwrap().write(), "A1");
        for text in ["A0", "XFE1", "A1048577", "XFE"] {
            assert_eq!(endpoint(text), Some(Written::Past), "{text}");
        }
        for text in ["A$", "1A", "A1B", "$", "1.5"] {
            assert_eq!(endpoint(text), None, "{text}");
        }
    }
}
