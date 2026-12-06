//! Data links (`spec/links/links.md`): what a sheet's cells, names and tables give a document
//! (LINK-SHEET-001), and the documents' anchors formulas name, each with its last value kept
//! once in the workbook (LINK-SHEET-002). The shapes are those of the document engine's links.

use std::collections::BTreeMap;
use std::rc::Rc;

use serde::{Deserialize, Serialize};

use crate::formula::{LinkKey, Place, shown_names, stored_input};
use crate::{CellRef, Error, FormulaError, NumberFormatKind, Range, Value, Workbook, numfmt};

/// Where a link points: `file` the workbook, `part` the document or sheet, and `at` the anchor
/// or address in it. `shown` is the text form as last displayed (LINK-REF-001).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkReference {
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub part: Option<String>,
    pub at: LinkAddress,
    pub shown: String,
}

/// An anchor's ID, or an address in the part's own form (`B4:D20`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum LinkAddress {
    Anchor { anchor: String },
    Range { range: String },
}

/// One number, string or boolean.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum LinkScalar {
    Number(f64),
    String(String),
    Boolean(bool),
}

/// What resolving a reference gives (LINK-VALUE-001).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LinkValue {
    Text {
        paragraphs: Vec<LinkParagraph>,
    },
    Value {
        value: LinkScalar,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        format: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        text: Option<String>,
    },
    Table {
        /// Whether `columns` are the source's own header row (a Sheet Table's, or a document
        /// table's repeated header row) rather than names made up for it (`Column 1`, …), which
        /// are not shown. Values cached before it was kept have none: see `LinkValue::header`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        header: Option<bool>,
        columns: Vec<LinkColumn>,
        rows: Vec<Vec<LinkCell>>,
    },
}

impl LinkValue {
    /// Whether a table's column names are a header row to show (LINK-VALUE-001): its flag, or for
    /// a value cached without one, unless the names are exactly `Column 1`, `Column 2`, ….
    #[must_use]
    pub fn header(&self) -> bool {
        match self {
            Self::Table {
                header: Some(header),
                ..
            } => *header,
            Self::Table { columns, .. } => !generated_columns(columns),
            _ => false,
        }
    }
}

/// Whether column names are the ones made up for a table with no header row.
fn generated_columns(columns: &[LinkColumn]) -> bool {
    columns
        .iter()
        .enumerate()
        .all(|(i, c)| c.name == format!("Column {}", i + 1))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkParagraph {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkColumn {
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkCell {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub value: Option<LinkScalar>,
}

/// Why a link could not be resolved (LINK-ERROR-001).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum LinkError {
    MissingFile,
    MissingAddress,
    NoAccess,
    WrongKind,
    Cycle,
}

/// A link the workbook's formulas name, with its last value: one for every place, however many
/// formulas name it, as Excel keeps an external link's cache (LINK-SHEET-002).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct DataLink {
    pub link: LinkReference,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cached: Option<LinkValue>,
    /// When it was last resolved, in milliseconds since 1970; 0 when never.
    pub checked: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub error: Option<LinkError>,
}

/// A link's place: the document and the anchor, by ID.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct LinkPlace {
    pub part: String,
    pub anchor: String,
}

/// A link the workbook keeps, with the formula cells that name it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct DataLinkUse {
    #[serde(flatten)]
    pub link: DataLink,
    /// The cells whose formulas name it, by sheet ID, in sheet and then cell order.
    pub cells: Vec<LinkCellRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkCellRef {
    pub sheet: String,
    pub row: u32,
    pub col: u32,
}

/// A place in a sheet a document can link to (LINK-RESOLVE-001 `list`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkSource {
    /// The name's or table's ID.
    pub id: String,
    pub name: String,
    /// `Table` or `Name`.
    pub kind: String,
    pub range: Range,
}

/// Cells of a sheet, by the sheet's ID.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct LinkArea {
    pub sheet: String,
    pub range: Range,
}

/// The workbook's links, by place.
pub(crate) type Links = Rc<BTreeMap<LinkKey, DataLink>>;

/// The prefix of the hidden names Copy Link makes (LINK-ANCHOR-001).
pub const LINK_NAME_PREFIX: &str = "_Link";

/// Whether a defined name is one of the hidden anchors links make: shown nowhere.
pub fn is_link_name(name: &str) -> bool {
    name.get(..LINK_NAME_PREFIX.len())
        .is_some_and(|start| start.eq_ignore_ascii_case(LINK_NAME_PREFIX))
}

impl DataLink {
    /// Its place, for a link into a document's anchor.
    pub(crate) fn key(&self) -> Option<LinkKey> {
        match (&self.link.part, &self.link.at) {
            (Some(part), LinkAddress::Anchor { anchor }) => Some((part.clone(), anchor.clone())),
            _ => None,
        }
    }

    pub(crate) fn check(&self) -> Result<LinkKey, Error> {
        let invalid = |why: &str| Error::InvalidFile(format!("invalid data link: {why}"));
        let key = self
            .key()
            .ok_or_else(|| invalid("it must name a part and an anchor"))?;
        crate::objects::check_id(&key.0)?;
        crate::objects::check_id(&key.1)?;
        crate::objects::check_id(&self.link.file)?;
        if !self.checked.is_finite() || self.checked < 0.0 {
            return Err(invalid("its check time"));
        }
        if let Some(LinkValue::Table { columns, rows, .. }) = &self.cached
            && (columns.is_empty() || rows.iter().any(|row| row.len() != columns.len()))
        {
            return Err(invalid("a linked table needs a rectangular grid"));
        }
        Ok(key)
    }
}

fn scalar(value: &LinkScalar, format: Option<&str>) -> Value {
    match value {
        LinkScalar::Number(n) if n.is_finite() => Value::Number(*n),
        LinkScalar::Number(_) => Value::Error(FormulaError::Number),
        LinkScalar::Boolean(b) => Value::Bool(*b),
        LinkScalar::String(text) if format == Some("date") => {
            iso_date(text).map_or_else(|| Value::Text(text.clone()), Value::Number)
        }
        LinkScalar::String(text) => Value::Text(text.clone()),
    }
}

/// An ISO 8601 date (`2026-12-06`, with a time of day after `T` or not) as a date serial.
fn iso_date(text: &str) -> Option<f64> {
    let (date, time) = text.split_once('T').unwrap_or((text, ""));
    let mut parts = date.splitn(3, '-').map(str::parse::<i32>);
    let (year, month, day) = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    let day = f64::from(numfmt::serial(year, month, day)?);
    let time = time.trim_end_matches('Z');
    let mut clock = time.split(':').map(|p| p.parse::<f64>().unwrap_or(0.0));
    let (h, m, s) = (
        clock.next().unwrap_or(0.0),
        clock.next().unwrap_or(0.0),
        clock.next().unwrap_or(0.0),
    );
    Some(day + (h * 3600.0 + m * 60.0 + s) / 86_400.0)
}

/// What a formula's link gives (LINK-SHEET-002): one value, or a table's rows (its column
/// names first) as an array of so many rows and columns.
pub(crate) enum LinkAnswer {
    Value(Value),
    Array(usize, usize, Vec<Value>),
}

pub(crate) fn link_answer(entry: Option<&DataLink>) -> LinkAnswer {
    let Some(entry) = entry else {
        return LinkAnswer::Value(Value::Error(FormulaError::NotAvailable));
    };
    match &entry.cached {
        None if entry.error.is_some() => LinkAnswer::Value(Value::Error(FormulaError::Reference)),
        None => LinkAnswer::Value(Value::Error(FormulaError::NotAvailable)),
        Some(LinkValue::Text { paragraphs }) => LinkAnswer::Value(Value::Text(
            paragraphs
                .iter()
                .map(|p| p.text.as_str())
                .collect::<Vec<_>>()
                .join("\n"),
        )),
        Some(LinkValue::Value { value, format, .. }) => {
            LinkAnswer::Value(scalar(value, format.as_deref()))
        }
        Some(value @ LinkValue::Table { columns, rows, .. }) => {
            // It starts with the column names only when they are a header row (LINK-SHEET-002).
            let header = value.header();
            if rows.is_empty() && !header {
                // Nothing to show, as Excel's empty array.
                return LinkAnswer::Value(Value::Error(FormulaError::Calc));
            }
            let mut values = Vec::with_capacity((rows.len() + 1) * columns.len());
            if header {
                values.extend(columns.iter().map(|c| Value::Text(c.name.clone())));
            }
            for row in rows {
                values.extend(row.iter().map(|cell| match &cell.value {
                    Some(value) => scalar(value, None),
                    None if cell.text.is_empty() => Value::Empty,
                    None => Value::Text(cell.text.clone()),
                }));
            }
            LinkAnswer::Array(
                rows.len() + usize::from(header),
                columns.len().max(1),
                values,
            )
        }
    }
}

/// The number format a link's value takes when its cell has none: a date's, or the source's.
pub(crate) fn link_format(entry: &DataLink) -> Option<crate::NumberFormat> {
    let Some(LinkValue::Value {
        format: Some(format),
        ..
    }) = &entry.cached
    else {
        return None;
    };
    if format == "date" {
        return Some(crate::NumberFormat {
            kind: NumberFormatKind::Date,
            pattern: None,
        });
    }
    numfmt::is_valid_pattern(format).then(|| crate::NumberFormat {
        kind: NumberFormatKind::Custom,
        pattern: Some(format.clone()),
    })
}

impl Workbook {
    /// The links the workbook keeps, with the cells whose formulas name each.
    pub fn data_links(&self) -> Vec<DataLinkUse> {
        let mut uses: BTreeMap<&LinkKey, Vec<LinkCellRef>> = BTreeMap::new();
        for (place, keys) in self.formulas.link_uses() {
            for key in keys {
                uses.entry(key).or_default().push(LinkCellRef {
                    sheet: self.sheets[place.sheet].id.clone(),
                    row: place.at.row,
                    col: place.at.col,
                });
            }
        }
        self.formulas
            .links
            .iter()
            .map(|(key, link)| DataLinkUse {
                link: link.clone(),
                cells: uses.remove(key).unwrap_or_default(),
            })
            .collect()
    }

    pub(crate) fn set_data_link(&mut self, link: DataLink) -> Result<(), Error> {
        let key = link.check()?;
        if self.formulas.links.get(&key) == Some(&link) {
            return Ok(());
        }
        Rc::make_mut(&mut self.formulas.links).insert(key.clone(), link);
        self.formulas.links_changed(&self.sheets, &[key]);
        Ok(())
    }

    pub(crate) fn remove_data_link(&mut self, place: LinkPlace) {
        let key = (place.part, place.anchor);
        if Rc::make_mut(&mut self.formulas.links)
            .remove(&key)
            .is_some()
        {
            self.formulas.links_changed(&self.sheets, &[key]);
        }
    }

    /// A formula's input as it is kept: links typed by the names a kept link shows rewritten
    /// as its IDs, so that renaming the document or anchor keeps the formula working.
    pub(crate) fn stored_formula(&self, input: String) -> String {
        if self.formulas.links.is_empty() || !input.starts_with('=') || !input.contains('#') {
            return input;
        }
        let links = &self.formulas.links;
        match stored_input(
            &input,
            |key| links.contains_key(key),
            |part, anchor| self.link_named(part, anchor),
        ) {
            std::borrow::Cow::Borrowed(_) => input,
            std::borrow::Cow::Owned(stored) => stored,
        }
    }

    /// The link a formula's names stand for (as its reference last showed them, without case).
    fn link_named(&self, part: &str, anchor: &str) -> Option<LinkKey> {
        let (part, anchor) = (part.to_lowercase(), anchor.to_lowercase());
        self.formulas.links.iter().find_map(|(key, link)| {
            let (p, a) = shown_names(&link.link.shown)?;
            (p.to_lowercase() == part && a.to_lowercase() == anchor).then(|| key.clone())
        })
    }

    /// The links a formula names by a document's and an anchor's names that the workbook has
    /// no link for yet, as written: the app resolves them, and adds each (`setDataLink`) with
    /// the formula (LINK-SHEET-002).
    pub fn unknown_links(&self, input: &str) -> Vec<LinkPlace> {
        if !input.starts_with('=') || !input.contains('#') {
            return Vec::new();
        }
        let mut unknown: Vec<LinkPlace> = Vec::new();
        for (part, anchor) in crate::formula::written_links(input) {
            let key = (part, anchor);
            if self.formulas.links.contains_key(&key) || self.link_named(&key.0, &key.1).is_some() {
                continue;
            }
            let place = LinkPlace {
                part: key.0,
                anchor: key.1,
            };
            if !unknown.contains(&place) {
                unknown.push(place);
            }
        }
        unknown
    }

    /// The link kept for a place, if the workbook has one.
    pub fn data_link(&self, part: &str, anchor: &str) -> Option<DataLink> {
        self.formulas
            .links
            .get(&(part.to_owned(), anchor.to_owned()))
            .cloned()
    }

    /// The references of the links the formulas of a sheet name, each once: what the open
    /// sheet watches (LINK-SHEET-003).
    ///
    /// # Errors
    /// Returns an error when the workbook has no such sheet.
    pub fn sheet_link_references(&self, sheet: &str) -> Result<Vec<LinkReference>, Error> {
        let index = self.sheet_index(sheet)?;
        Ok(self
            .formulas
            .sheet_link_keys(index)
            .into_iter()
            .filter_map(|key| self.formulas.links.get(key).map(|l| l.link.clone()))
            .collect())
    }

    /// The links one cell's formula names, each once, by place.
    ///
    /// # Errors
    /// Returns an error when the workbook has no such sheet.
    pub fn cell_data_links(&self, sheet: &str, at: CellRef) -> Result<Vec<LinkPlace>, Error> {
        let index = self.sheet_index(sheet)?;
        Ok(self
            .formulas
            .cell_link_keys(Place { sheet: index, at })
            .into_iter()
            .map(|(part, anchor)| LinkPlace {
                part: part.clone(),
                anchor: anchor.clone(),
            })
            .collect())
    }

    /// The cells a Sheet Table or a defined name (any, hidden ones too) covers, by its ID: where
    /// "Open Source" goes (LINK-SHEET-005).
    pub fn link_anchor_area(&self, anchor: &str) -> Option<LinkArea> {
        for sheet in &self.sheets {
            if let Some(table) = sheet.objects.tables.iter().find(|t| t.id == anchor) {
                return Some(LinkArea {
                    sheet: sheet.id.clone(),
                    range: table.range,
                });
            }
        }
        let definition = self.formulas.names.values().find(|n| n.id == anchor)?;
        let (sheet, range) = self.name_area(definition)?;
        Some(LinkArea {
            sheet: self.sheets[sheet].id.clone(),
            range,
        })
    }

    /// A formula as people read it: each link by the names its reference last showed.
    pub(crate) fn shown_formula<'a>(&self, input: &'a str) -> std::borrow::Cow<'a, str> {
        if self.formulas.links.is_empty() || !input.contains('#') {
            return std::borrow::Cow::Borrowed(input);
        }
        crate::formula::shown_input(input, |key| {
            self.formulas.links.get(key).map(|l| l.link.shown.as_str())
        })
    }

    /// What a sheet's cells, a name or a Sheet Table give a document (LINK-SHEET-001, LINK-VALUE-003):
    /// `value` for one cell, `table` for more. `sheet` is the sheet's ID; `at` names a defined
    /// name or table by its ID, or a range of that sheet by its address.
    ///
    /// # Errors
    ///
    /// [`LinkError::MissingAddress`] when there is no such sheet, name, table or address.
    pub fn link_value(&self, sheet: &str, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        let missing = LinkError::MissingAddress;
        let index = self.sheet_index(sheet).map_err(|_| missing)?;
        match at {
            LinkAddress::Range { range } => {
                let range = crate::parse_range(range).map_err(|_| missing)?;
                Ok(self.range_value(index, range, None))
            }
            LinkAddress::Anchor { anchor } => {
                if let Some((sheet, table)) = self.sheets.iter().enumerate().find_map(|(i, s)| {
                    s.objects
                        .tables
                        .iter()
                        .find(|t| t.id == *anchor)
                        .map(|t| (i, t))
                }) {
                    let names = table.has_header.then(|| self.column_names(sheet, table));
                    let mut range = table.range;
                    if table.has_header {
                        range.start_row += 1;
                    }
                    return Ok(self.range_value(sheet, range, names.as_deref()));
                }
                let definition = self
                    .formulas
                    .names
                    .values()
                    .find(|n| n.id == *anchor)
                    .ok_or(missing)?;
                let (sheet, range) = self.name_area(definition).ok_or(missing)?;
                Ok(self.range_value(sheet, range, None))
            }
        }
    }

    /// One cell's value, or a range's table with the rows and columns that show.
    fn range_value(&self, sheet: usize, range: Range, names: Option<&[String]>) -> LinkValue {
        let data = &self.sheets[sheet];
        if names.is_none() && range.is_single_cell() {
            let (value, format, text) = self.link_cell(
                sheet,
                CellRef {
                    row: range.start_row,
                    col: range.start_col,
                },
            );
            return LinkValue::Value {
                value: value.unwrap_or(LinkScalar::String(String::new())),
                format,
                text: Some(text),
            };
        }
        let filtered = self.filtered_rows_at(sheet);
        // Whole rows or columns are read only as far as anything is in them.
        let (mut last_row, mut last_col) = (range.end_row, range.end_col);
        if range.end_row == crate::MAX_ROWS - 1 || range.end_col == crate::MAX_COLS - 1 {
            let end = self.used_end(sheet).unwrap_or(CellRef { row: 0, col: 0 });
            if range.end_row == crate::MAX_ROWS - 1 {
                last_row = end.row.max(range.start_row);
            }
            if range.end_col == crate::MAX_COLS - 1 {
                last_col = end.col.max(range.start_col);
            }
        }
        let cols: Vec<u32> = (range.start_col..=last_col)
            .filter(|&c| !data.columns.is_hidden(c))
            .collect();
        let columns = cols
            .iter()
            .enumerate()
            .map(|(i, &col)| LinkColumn {
                name: match &names {
                    Some(names) => names
                        .get((col - range.start_col) as usize)
                        .cloned()
                        .unwrap_or_default(),
                    None => format!("Column {}", i + 1),
                },
            })
            .collect();
        let mut rows = Vec::new();
        for row in range.start_row..=last_row {
            if data.rows.is_hidden(row) || filtered.binary_search(&row).is_ok() {
                continue;
            }
            rows.push(
                cols.iter()
                    .map(|&col| {
                        let at = CellRef { row, col };
                        if data
                            .merges
                            .iter()
                            .any(|m| m.has(at) && (m.start_row, m.start_col) != (row, col))
                        {
                            return LinkCell {
                                text: String::new(),
                                value: None,
                            };
                        }
                        let (value, _, text) = self.link_cell(sheet, at);
                        LinkCell { text, value }
                    })
                    .collect(),
            );
        }
        LinkValue::Table {
            header: Some(names.is_some()),
            columns,
            rows,
        }
    }

    /// A cell's value, number format and text as it shows them; no value when it is empty.
    fn link_cell(&self, sheet: usize, at: CellRef) -> (Option<LinkScalar>, Option<String>, String) {
        let place = Place { sheet, at };
        let view = match self.sheets[sheet].cells.get(&at) {
            Some(input) => Some(self.view(place, input)),
            None => self
                .formulas
                .spilled(place)
                .map(|value| self.shown(place, "", value)),
        };
        let Some(view) = view else {
            return (None, None, String::new());
        };
        let value = match &view.value {
            Value::Number(n) => Some(LinkScalar::Number(*n)),
            Value::Text(t) => Some(LinkScalar::String(t.clone())),
            Value::Bool(b) => Some(LinkScalar::Boolean(*b)),
            Value::Empty => None,
            Value::Error(e) => Some(LinkScalar::String(numfmt::error_code(*e).to_owned())),
        };
        let format = if matches!(view.value, Value::Number(_)) {
            self.number_format_at(place)
                .filter(|f| f.kind != NumberFormatKind::Automatic)
                .and_then(|f| numfmt::pattern_of(&f))
        } else {
            None
        };
        (value, format, view.display)
    }

    /// The number format a cell shows a number in: its own, or one its formula takes.
    fn number_format_at(&self, place: Place) -> Option<crate::NumberFormat> {
        let own = self.sheets[place.sheet]
            .formats
            .get(place.at)
            .and_then(|f| f.number_format.clone())
            .filter(|f| f.kind != NumberFormatKind::Automatic);
        own.or_else(|| {
            self.sheets[place.sheet]
                .cells
                .get(&place.at)
                .filter(|input| input.starts_with('='))
                .and_then(|_| self.formulas.inherited_format(&self.sheets, place))
        })
    }

    /// The places of a sheet a document can link to, in order: its Sheet Tables, then the
    /// defined names over cells of it that people see.
    ///
    /// # Errors
    /// Returns an error when the workbook has no such sheet.
    pub fn link_sources(&self, sheet: &str) -> Result<Vec<LinkSource>, Error> {
        let index = self.sheet_index(sheet)?;
        let mut sources: Vec<LinkSource> = self.sheets[index]
            .objects
            .tables
            .iter()
            .map(|t| LinkSource {
                id: t.id.clone(),
                name: t.name.clone(),
                kind: "Table".into(),
                range: t.range,
            })
            .collect();
        for definition in self.formulas.names.values() {
            if is_link_name(&definition.name) {
                continue;
            }
            if let Some((at, range)) = self.name_area(definition)
                && at == index
            {
                sources.push(LinkSource {
                    id: definition.id.clone(),
                    name: definition.name.clone(),
                    kind: "Name".into(),
                    range,
                });
            }
        }
        Ok(sources)
    }

    /// The anchor a selection of cells is exactly: a Sheet Table, a defined name people see,
    /// or a hidden `_Link` name made before (LINK-SHEET-001). `None` when there is none yet.
    ///
    /// # Errors
    /// Returns an error when the workbook has no such sheet.
    pub fn link_anchor_at(&self, sheet: &str, range: Range) -> Result<Option<String>, Error> {
        let index = self.sheet_index(sheet)?;
        if let Some(table) = self.sheets[index]
            .objects
            .tables
            .iter()
            .find(|t| t.range == range)
        {
            return Ok(Some(table.id.clone()));
        }
        let mut hidden = None;
        for definition in self.formulas.names.values() {
            if definition.scope.is_some() && definition.scope.as_deref() != Some(sheet) {
                continue;
            }
            if self.name_area(definition) == Some((index, range)) {
                if !is_link_name(&definition.name) {
                    return Ok(Some(definition.id.clone()));
                }
                hidden.get_or_insert_with(|| definition.id.clone());
            }
        }
        Ok(hidden)
    }

    /// The name the next hidden link anchor takes: `_Link1`, `_Link2`, … the first unused.
    pub fn next_link_name(&self) -> String {
        let mut n = 1u32;
        loop {
            let name = format!("{LINK_NAME_PREFIX}{n}");
            let lower = name.to_lowercase();
            if !self.formulas.names.keys().any(|(taken, _)| *taken == lower) {
                return name;
            }
            n += 1;
        }
    }
}
