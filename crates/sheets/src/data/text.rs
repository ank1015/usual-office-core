use serde::{Deserialize, Serialize};

use crate::objects::value_text;
use crate::{CellRef, Error, MAX_COLS, MAX_INPUT_LEN, MAX_ROWS, Range, Value, Workbook};

const MAX_WRITES: usize = 100_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum SplitDelimiter {
    Tab,
    Semicolon,
    Comma,
    Space,
    Custom { text: String },
}

impl SplitDelimiter {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "tab" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Tab),
            "semicolon" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Semicolon),
            "comma" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Comma),
            "space" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Space),
            "custom" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "text" => text: String },
                Self::Custom { text }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["tab", "semicolon", "comma", "space", "custom"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for SplitDelimiter {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

impl SplitDelimiter {
    fn separator(&self) -> Result<&str, Error> {
        match self {
            Self::Tab => Ok("\t"),
            Self::Semicolon => Ok(";"),
            Self::Comma => Ok(","),
            Self::Space => Ok(" "),
            Self::Custom { text }
                if !text.is_empty() && text.chars().count() <= 32 && !text.contains('"') =>
            {
                Ok(text)
            }
            Self::Custom { .. } => Err(Error::InvalidData(
                "a custom separator needs 1 to 32 characters without a double quote",
            )),
        }
    }
}

/// Excel's Text qualifier: the character that quotes a field, whose delimiters are then part
/// of it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum SplitQualifier {
    #[default]
    DoubleQuote,
    SingleQuote,
    None,
}

impl SplitQualifier {
    fn char(self) -> Option<char> {
        match self {
            Self::DoubleQuote => Some('"'),
            Self::SingleQuote => Some('\''),
            Self::None => None,
        }
    }
}

/// The order of a date's day, month and year, as Excel's Date column format names them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "lowercase")]
pub enum DateOrder {
    Dmy,
    Mdy,
    Ymd,
    Myd,
    Dym,
    Ydm,
}

/// Excel's Column data format, for a column of the result.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum SplitColumnFormat {
    /// Numbers and dates become them, as typing them would.
    #[default]
    General,
    /// Written as it is.
    Text,
    /// A date read in this order; written as text when it is not one.
    Date { order: DateOrder },
    /// Do not import column: not written, and the next columns move left.
    Skip,
}

impl SplitColumnFormat {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "general" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::General),
            "text" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Text),
            "date" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "order" => order: DateOrder },
                Self::Date { order }
            ),
            "skip" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Skip),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["general", "text", "date", "skip"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for SplitColumnFormat {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// Excel's Convert Text to Columns choices besides the delimiters.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SplitOptions {
    /// Fixed width: where each field ends, in characters from the start, ascending. The
    /// delimiters are then not used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub fixed_widths: Option<Vec<u32>>,
    /// Treat consecutive delimiters as one.
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub consecutive_as_one: bool,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub qualifier: SplitQualifier,
    /// The top left of the result; the source's first cell when not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub destination: Option<CellRef>,
    /// Each column's format, from the first; columns past these are General.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub columns: Vec<SplitColumnFormat>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct DataWrite {
    pub at: CellRef,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct SplitTextPreview {
    pub writes: Vec<DataWrite>,
    #[cfg_attr(feature = "tsify", tsify(type = "SheetCellRef | null"))]
    pub conflict: Option<CellRef>,
}

/// How a piece is written: as if typed, or as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WriteKind {
    Entry,
    Literal,
}

/// A split's writes, each with how it is written, and its first occupied destination.
type Plan = (Vec<(DataWrite, WriteKind)>, Option<CellRef>);

/// A piece as its column's format writes it; `None` for a column not imported.
fn formatted(
    piece: String,
    format: SplitColumnFormat,
    fixed: bool,
    this_year: i32,
) -> Option<(String, WriteKind)> {
    match format {
        SplitColumnFormat::Skip => None,
        SplitColumnFormat::Text => Some((piece, WriteKind::Literal)),
        // Fixed-width fields are padded with spaces.
        SplitColumnFormat::General if fixed => Some((piece.trim().to_owned(), WriteKind::Entry)),
        SplitColumnFormat::General => Some((piece, WriteKind::Entry)),
        SplitColumnFormat::Date { order } => {
            let trimmed = piece.trim();
            Some(
                match ordered_date(trimmed, order).filter(|day| {
                    crate::numfmt::entry(day.clone(), None, this_year)
                        .1
                        .is_some()
                }) {
                    Some(day) => (day, WriteKind::Entry),
                    None => (trimmed.to_owned(), WriteKind::Literal),
                },
            )
        }
    }
}

fn too_wide() -> Error {
    Error::Bounds("split text would exceed the worksheet's width")
}

fn split(
    text: &str,
    separators: &[&str],
    qualifier: Option<char>,
    consecutive_as_one: bool,
) -> Result<Vec<String>, Error> {
    let mut fields = Vec::new();
    let mut field = String::new();
    let mut rest = text;
    let mut quoted = false;
    let mut closed = false;
    // Whether the last thing read was a delimiter: with consecutive ones as one, the next
    // delimiter then ends no field.
    let mut after_separator = false;
    while let Some(ch) = rest.chars().next() {
        let after = &rest[ch.len_utf8()..];
        if quoted {
            if Some(ch) == qualifier {
                if let Some(unescaped) = after.strip_prefix(ch) {
                    field.push(ch);
                    rest = unescaped;
                    continue;
                }
                quoted = false;
                closed = true;
            } else {
                field.push(ch);
            }
        } else if let Some(next) = separators.iter().find_map(|&s| rest.strip_prefix(s)) {
            if !(consecutive_as_one && after_separator) {
                fields.push(std::mem::take(&mut field));
            }
            if fields.len() >= MAX_COLS as usize {
                return Err(too_wide());
            }
            closed = false;
            after_separator = true;
            rest = next;
            continue;
        } else if closed {
            return Err(Error::InvalidData("a quoted field must end at a delimiter"));
        } else if Some(ch) == qualifier && field.is_empty() {
            quoted = true;
        } else {
            field.push(ch);
        }
        after_separator = false;
        rest = after;
    }
    if quoted {
        return Err(Error::InvalidData("a quoted field has no closing quote"));
    }
    fields.push(field);
    Ok(fields)
}

/// The fields of fixed width: cut at each break, counted in characters.
fn cut(text: &str, breaks: &[u32]) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut fields = Vec::new();
    let mut from = 0;
    for end in breaks.iter().map(|&b| b as usize).chain([usize::MAX]) {
        if from >= chars.len() {
            break;
        }
        let to = end.min(chars.len());
        fields.push(chars[from..to].iter().collect());
        from = to;
    }
    fields
}

/// A date's pieces read in `order`, written as typing reads a date (month/day/year); `None`
/// when they are not three numbers.
fn ordered_date(text: &str, order: DateOrder) -> Option<String> {
    let parts: Vec<&str> = text
        .split(['/', '-', '.', ' '])
        .filter(|part| !part.is_empty())
        .collect();
    let [a, b, c] = parts[..] else {
        return None;
    };
    if !parts
        .iter()
        .all(|part| part.chars().all(|c| c.is_ascii_digit()))
    {
        return None;
    }
    let (day, month, year) = match order {
        DateOrder::Dmy => (a, b, c),
        DateOrder::Mdy => (b, a, c),
        DateOrder::Ymd => (c, b, a),
        DateOrder::Myd => (c, a, b),
        DateOrder::Dym => (a, c, b),
        DateOrder::Ydm => (b, c, a),
    };
    Some(format!("{month}/{day}/{year}"))
}

fn check_options(delimiters: &[SplitDelimiter], options: &SplitOptions) -> Result<(), Error> {
    if let Some(breaks) = &options.fixed_widths {
        if breaks.is_empty()
            || breaks.len() >= MAX_COLS as usize
            || breaks[0] == 0
            || breaks.windows(2).any(|pair| pair[0] >= pair[1])
            || breaks.last().is_some_and(|&b| b as usize > MAX_INPUT_LEN)
        {
            return Err(Error::InvalidData(
                "fixed widths need ascending breaks after the first character",
            ));
        }
    } else if delimiters.is_empty() || delimiters.len() > 5 {
        return Err(Error::InvalidData("select one to five separators"));
    }
    if options.columns.len() > MAX_COLS as usize {
        return Err(too_wide());
    }
    Ok(())
}

impl Workbook {
    /// The cell writes and first occupied destination for Split Text to Columns.
    ///
    /// # Errors
    /// Returns an error for an invalid request or output past the worksheet limits.
    pub fn split_text_preview(
        &self,
        sheet: &str,
        source: Range,
        delimiters: &[SplitDelimiter],
        options: &SplitOptions,
    ) -> Result<SplitTextPreview, Error> {
        let (writes, conflict) = self.split_text_plan(sheet, source, delimiters, options)?;
        Ok(SplitTextPreview {
            writes: writes.into_iter().map(|(write, _)| write).collect(),
            conflict,
        })
    }

    /// The preview's writes, each with how it is written.
    pub(crate) fn split_text_plan(
        &self,
        sheet: &str,
        source: Range,
        delimiters: &[SplitDelimiter],
        options: &SplitOptions,
    ) -> Result<Plan, Error> {
        source.check()?;
        let index = self.sheet_index(sheet)?;
        let data = &self.sheets[index];
        if source.start_col != source.end_col || !data.bounds().contains(source) {
            return Err(Error::InvalidData(
                "select part of one existing source column",
            ));
        }
        check_options(delimiters, options)?;
        // A whole column splits as far as the sheet is used.
        let source = Range {
            end_row: self.used_end(index).map_or(source.start_row, |end| {
                end.row.clamp(source.start_row, source.end_row)
            }),
            ..source
        };
        let destination = options.destination.unwrap_or(CellRef {
            row: source.start_row,
            col: source.start_col,
        });
        CellRef::new(destination.row, destination.col)?;
        if destination.row + (source.end_row - source.start_row) >= MAX_ROWS {
            return Err(Error::Bounds(
                "split text would go past the worksheet's last row",
            ));
        }
        let mut separators = delimiters
            .iter()
            .map(SplitDelimiter::separator)
            .collect::<Result<Vec<_>, _>>()?;
        usual_base::sort::sort_by_key(&mut separators, |s| std::cmp::Reverse(s.len()));
        let this_year = self.formulas.this_year();
        let mut conflict = None;
        let mut writes = Vec::new();
        for row in source.start_row..=source.end_row {
            let at = CellRef {
                row,
                col: source.start_col,
            };
            let value = self.data_value(index, at);
            if matches!(value, Value::Empty | Value::Error(_)) {
                continue;
            }
            let text = value_text(&value);
            if text.is_empty() {
                continue;
            }
            let parts = match &options.fixed_widths {
                Some(breaks) => cut(&text, breaks),
                None => split(
                    &text,
                    &separators,
                    options.qualifier.char(),
                    options.consecutive_as_one,
                )?,
            };
            let out_row = destination.row + (row - source.start_row);
            let mut col = destination.col;
            for (offset, piece) in parts.into_iter().enumerate() {
                let format = options.columns.get(offset).copied().unwrap_or_default();
                let fixed = options.fixed_widths.is_some();
                let Some((text, kind)) = formatted(piece, format, fixed, this_year) else {
                    continue;
                };
                if col >= MAX_COLS {
                    return Err(too_wide());
                }
                if writes.len() >= MAX_WRITES {
                    return Err(Error::Bounds("split text can write up to 100,000 cells"));
                }
                let target = CellRef { row: out_row, col };
                col += 1;
                if target != at
                    && conflict.is_none()
                    && (data.cells.contains_key(&target)
                        || self
                            .formulas
                            .spilled(crate::formula::Place {
                                sheet: index,
                                at: target,
                            })
                            .is_some())
                {
                    conflict = Some(target);
                }
                writes.push((DataWrite { at: target, text }, kind));
            }
        }
        Ok((writes, conflict))
    }
}
