//! Table references, as Sheets and Excel write them: `Table1` (its data), `Table1[Column]`,
//! `Table1[[Col1]:[Col2]]`, `Table1[#All]`, `Table1[#Data]`, `Table1[#Headers]`,
//! `Table1[[#Headers],[Column]]` and `Table1[@Column]` (the formula's own row). A table is
//! found by name when the formula is worked out, so a table added, resized or moved later is
//! what the reference gives; renaming a table or a column rewrites the references to it.

use crate::cell::column_name;
use crate::objects::Table;
use crate::{CellRef, FormulaError};

use super::{
    Area,
    parse::{Kind, tokenize},
};

/// Which rows of a table a reference takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Structured references may combine row specifiers such as [#Headers],[#Data]"
)]
pub(crate) struct Rows {
    totals: bool,
    headers: bool,
    data: bool,
    /// The formula's own row (`@`, `#This Row`).
    this_row: bool,
}

/// A table reference as written.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct TableRef {
    pub(crate) table: String,
    pub(super) implicit: bool,
    /// The sheet of a sheet's own defined name written `Sheet!Name`.
    pub(super) sheet: Option<usize>,
    rows: Rows,
    /// The first and last column, by name; all of them when `None`.
    columns: Option<(String, String)>,
}

/// A column name as written in brackets: `'` makes the next character itself.
fn unescape(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '\'' {
            if let Some(next) = chars.next() {
                out.push(next);
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn escape(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if matches!(c, '[' | ']' | '#' | '\'' | '@') {
            out.push('\'');
        }
        out.push(c);
    }
    out
}

/// The length of a bracketed part from its `[` to its matching `]`, `'` escaping.
pub(super) fn bracket_len(text: &str) -> Option<usize> {
    let mut depth = 0;
    let mut chars = text.char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '\'' => {
                chars.next();
            }
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i + 1);
                }
            }
            _ => {}
        }
    }
    None
}

/// The bracketed items of `[[a],[b]:[c]]`'s inside, split at top-level commas.
fn items(inner: &str) -> Option<Vec<&str>> {
    let mut items = Vec::new();
    let mut rest = inner.trim();
    while !rest.is_empty() {
        let end = if rest.starts_with('[') {
            let mut end = bracket_len(rest)?;
            // `[a]:[b]`
            let after = rest[end..].trim_start();
            if let Some(next) = after.strip_prefix(':') {
                let next = next.trim_start();
                end = rest.len() - next.len() + bracket_len(next)?;
            }
            end
        } else {
            rest.find(',').unwrap_or(rest.len())
        };
        items.push(rest[..end].trim());
        rest = rest[end..].trim_start();
        match rest.strip_prefix(',') {
            Some(next) => rest = next.trim_start(),
            None if rest.is_empty() => {}
            None => return None,
        }
    }
    Some(items)
}

fn specifier(text: &str, rows: &mut Rows) -> bool {
    match text.to_ascii_lowercase().as_str() {
        "#all" => {
            rows.totals = true;
            rows.headers = true;
            rows.data = true;
        }
        "#data" => rows.data = true,
        "#totals" => rows.totals = true,
        "#headers" => rows.headers = true,
        "#this row" => rows.this_row = true,
        _ => return false,
    }
    true
}

/// A column range item: `[a]`, `[a]:[b]`, or a bare name.
fn column_item(item: &str) -> Option<(String, String)> {
    let one = |part: &str| -> Option<String> {
        let part = part.trim();
        let name = match part.strip_prefix('[') {
            Some(inner) => inner.strip_suffix(']')?,
            None => part,
        };
        Some(unescape(name).trim().to_owned())
    };
    if item.starts_with('[') {
        let end = bracket_len(item)?;
        let first = one(&item[..end])?;
        let rest = item[end..].trim_start();
        match rest.strip_prefix(':') {
            Some(last) => Some((first, one(last)?)),
            None if rest.is_empty() => Some((first.clone(), first)),
            None => None,
        }
    } else {
        let name = one(item)?;
        Some((name.clone(), name))
    }
}

impl TableRef {
    /// A whole table's data: its name alone.
    pub(super) fn bare(name: &str) -> Self {
        Self {
            table: name.to_owned(),
            implicit: true,
            sheet: None,
            rows: Rows::default(),
            columns: None,
        }
    }

    /// A sheet's own defined name, `Sheet!Name`.
    pub(super) fn qualified_name(name: &str, sheet: usize) -> Self {
        Self {
            sheet: Some(sheet),
            ..Self::bare(name)
        }
    }

    /// A reference as written, `Name[...]`: `None` when it is not one.
    pub(super) fn parse(text: &str) -> Option<Self> {
        let open = text.find('[')?;
        let table = text[..open].to_owned();
        let inner = text[open + 1..].strip_suffix(']')?;
        let mut rows = Rows::default();
        let mut columns = None;
        let inner = inner.trim();
        if let Some(rest) = inner.strip_prefix('@') {
            rows.this_row = true;
            let rest = rest.trim();
            if !rest.is_empty() {
                columns = Some(column_item(rest)?);
            }
        } else if inner.starts_with('[') {
            for item in items(inner)? {
                let bracketed = item.strip_prefix('[').and_then(|i| i.strip_suffix(']'));
                match bracketed {
                    Some(spec) if spec.starts_with('#') && !spec.contains(']') => {
                        if !specifier(spec.trim(), &mut rows) {
                            return None;
                        }
                    }
                    _ if item.starts_with('@') => {
                        rows.this_row = true;
                        columns = Some(column_item(item[1..].trim())?);
                    }
                    _ => {
                        if columns.is_some() {
                            return None;
                        }
                        columns = Some(column_item(item)?);
                    }
                }
            }
        } else if inner.starts_with('#') {
            if !specifier(inner, &mut rows) {
                return None;
            }
        } else if !inner.is_empty() {
            columns = Some((
                unescape(inner).trim().to_owned(),
                unescape(inner).trim().to_owned(),
            ));
        }
        Some(Self {
            table,
            implicit: false,
            sheet: None,
            rows,
            columns,
        })
    }

    /// The reference written again, as Excel writes one.
    fn write(&self) -> String {
        let column = |(a, b): &(String, String)| {
            if a.eq_ignore_ascii_case(b) {
                format!("[{}]", escape(a))
            } else {
                format!("[{}]:[{}]", escape(a), escape(b))
            }
        };
        let Rows {
            totals,
            headers,
            data,
            this_row,
        } = self.rows;
        let mut specifiers = Vec::new();
        if headers && data && totals {
            specifiers.push("[#All]".to_owned());
        } else {
            if headers {
                specifiers.push("[#Headers]".to_owned());
            }
            if data {
                specifiers.push("[#Data]".to_owned());
            }
            if totals {
                specifiers.push("[#Totals]".to_owned());
            }
        }
        let inside = if this_row {
            match &self.columns {
                Some((a, b))
                    if a.eq_ignore_ascii_case(b)
                        && !a.contains([' ', '[', ']', '#', '\'', '@']) =>
                {
                    format!("@{a}")
                }
                Some(columns) => format!("@{}", column(columns)),
                None => "#This Row".to_owned(),
            }
        } else {
            match (&self.columns, specifiers.is_empty()) {
                (Some((a, b)), true) if a.eq_ignore_ascii_case(b) => escape(a),
                (Some(columns), true) => column(columns),
                (Some(columns), false) => format!("{},{}", specifiers.join(","), column(columns)),
                (None, true) => String::new(),
                (None, false) if specifiers.len() == 1 => {
                    specifiers[0][1..specifiers[0].len() - 1].to_owned()
                }
                (None, false) => specifiers.join(","),
            }
        };
        format!("{}[{inside}]", self.table)
    }

    /// The cells it names in `table`, whose columns are named `names`, for a formula in `at`.
    pub(crate) fn area(
        &self,
        sheet: usize,
        table: &Table,
        names: &[String],
        at: CellRef,
    ) -> Result<Area, FormulaError> {
        let range = table.range;
        let index = |name: &str| {
            names
                .iter()
                .position(|n| n.eq_ignore_ascii_case(name))
                .ok_or(FormulaError::Reference)
        };
        let (first_col, last_col) = match &self.columns {
            Some((a, b)) => {
                let (a, b) = (index(a)?, index(b)?);
                let to = |i: usize| range.start_col + u32::try_from(i).unwrap_or(0);
                (to(a.min(b)), to(a.max(b)))
            }
            None => (range.start_col, range.end_col),
        };
        let header = table.has_header.then_some(range.start_row);
        let data_first = range.start_row + u32::from(table.has_header);
        let total = table.style.total_row == Some(true);
        let data_last = range.end_row.checked_sub(u32::from(total));
        let (first_row, last_row) = if self.rows.this_row {
            if !data_last.is_some_and(|end| (data_first..=end).contains(&at.row)) {
                return Err(FormulaError::Value);
            }
            (at.row, at.row)
        } else {
            let all = self.rows.headers && self.rows.data && self.rows.totals;
            let data = self.rows.data || !(self.rows.headers || self.rows.totals);
            let first = if all || self.rows.headers {
                header.unwrap_or(data_first)
            } else if data {
                data_first
            } else {
                range.end_row
            };
            let last = if all || self.rows.totals && total {
                range.end_row
            } else if data {
                data_last.ok_or(FormulaError::Reference)?
            } else {
                header.ok_or(FormulaError::Reference)?
            };
            if first > last
                || (!data
                    && ((self.rows.headers && header.is_none()) || (self.rows.totals && !total)))
            {
                return Err(FormulaError::Reference);
            }
            (first, last)
        };
        Ok(Area {
            sheet,
            first: CellRef {
                row: first_row,
                col: first_col,
            },
            last: CellRef {
                row: last_row,
                col: last_col,
            },
        })
    }

    /// Itself with a table, or a column of it, renamed. `None` when it does not change.
    pub(super) fn renamed(&self, change: &Rename) -> Option<Self> {
        if !self.table.eq_ignore_ascii_case(change.table()) {
            return None;
        }
        let mut next = self.clone();
        match change {
            Rename::Table { new, .. } => next.table.clone_from(new),
            Rename::Column { old, new, .. } => {
                let (a, b) = next.columns.as_mut()?;
                let mut changed = false;
                for name in [a, b] {
                    if name.eq_ignore_ascii_case(old) {
                        name.clone_from(new);
                        changed = true;
                    }
                }
                if !changed {
                    return None;
                }
            }
        }
        (next != *self).then_some(next)
    }
}

/// A renaming that formulas follow.
#[derive(Debug, Clone)]
pub(crate) enum Rename {
    Table {
        old: String,
        new: String,
    },
    Column {
        table: String,
        old: String,
        new: String,
    },
}

impl Rename {
    fn table(&self) -> &str {
        match self {
            Self::Table { old, .. } => old,
            Self::Column { table, .. } => table,
        }
    }
}

/// A structured reference token rewritten for a renaming, or `None`. `own` names the table the
/// formula is in, which `[@Column]` refers to.
pub(super) fn rewrite_token<'a>(
    text: &str,
    change: &Rename,
    own: impl FnOnce() -> Option<&'a str>,
) -> Option<String> {
    if text.starts_with('[') {
        // Written without the table's name, it stays so.
        let mut reference = TableRef::parse(text)?;
        own()?.clone_into(&mut reference.table);
        let mut renamed = reference.renamed(change)?;
        renamed.table.clear();
        Some(renamed.write())
    } else if text.contains('[') {
        TableRef::parse(text)?.renamed(change).map(|r| r.write())
    } else {
        match change {
            Rename::Table { old, new } if text.eq_ignore_ascii_case(old) => Some(new.clone()),
            _ => None,
        }
    }
}

/// Resolves references to the converted table in the formula's original context.
pub(crate) fn converted_input(
    input: &str,
    table: &Table,
    names: &[String],
    at: CellRef,
    other_sheet: Option<&str>,
) -> Option<String> {
    let tokens = tokenize(input)?;
    let mut rewritten = String::new();
    let mut start = 0;
    for (index, token) in tokens.iter().enumerate() {
        let token_text = &input[token.span.clone()];
        let reference = if token.kind == Kind::Structured {
            let reference = TableRef::parse(token_text)?;
            if reference.table.is_empty() {
                if other_sheet.is_some() || !table.range.has(at) {
                    continue;
                }
            } else if !reference.table.eq_ignore_ascii_case(&table.name) {
                continue;
            }
            reference
        } else if token.kind == Kind::Word
            && token_text.eq_ignore_ascii_case(&table.name)
            && !tokens
                .get(index + 1)
                .is_some_and(|next| matches!(next.kind, Kind::Open | Kind::Bang | Kind::Colon))
            && !index
                .checked_sub(1)
                .is_some_and(|prior| tokens[prior].kind == Kind::Bang)
        {
            TableRef::bare(token_text)
        } else {
            continue;
        };
        rewritten.push_str(&input[start..token.span.start]);
        match reference.area(0, table, names, at) {
            Ok(area) => {
                if let Some(sheet) = other_sheet {
                    rewritten.push('\'');
                    rewritten.push_str(&sheet.replace('\'', "''"));
                    rewritten.push_str("'!");
                }
                let address = |cell: CellRef| {
                    if reference.rows.this_row {
                        cell.to_a1()
                    } else {
                        format!("${}${}", column_name(cell.col), cell.row + 1)
                    }
                };
                rewritten.push_str(&address(area.first));
                if area.first != area.last {
                    rewritten.push(':');
                    rewritten.push_str(&address(area.last));
                }
            }
            Err(error) => rewritten.push_str(crate::numfmt::error_code(error)),
        }
        start = token.span.end;
    }
    if start == 0 {
        return None;
    }
    rewritten.push_str(&input[start..]);
    Some(rewritten)
}
