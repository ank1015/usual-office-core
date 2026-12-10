//! Tables, as Sheets' Convert to table makes them: a named range, its first row the header
//! (when it has one), each column with a name and a type, and a colour.

use serde::{Deserialize, Serialize};

use super::{check_id, value_text};
use crate::format::normalize_color;
use crate::formula::{Rename, converted_input};
use crate::{CellRef, Error, MAX_INPUT_LEN, Range, Value, Workbook};

/// A table as it is kept (and written in the file).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Table {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) range: Range,
    pub(crate) has_header: bool,
    /// One per column of the range, left to right.
    pub(crate) columns: Vec<TableColumn>,
    pub(crate) style: TableStyle,
}

/// A table's column as it is kept.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableColumn {
    /// The name, kept only for a table without a header: with one, the header cell names it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) name: Option<String>,
    pub(crate) column_type: ColumnType,
    /// A structured name from XLSX that differs from the header cell's actual input.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub(crate) imported_header: Option<ImportedTableHeader>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub(crate) struct ImportedTableHeader {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub input: Option<String>,
}

/// A table, as `tables(sheet)` lists it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct TableView {
    /// Unique among the workbook's tables.
    pub id: String,
    /// Unique among the workbook's tables, without case.
    pub name: String,
    /// All of the table, its header row included.
    pub range: Range,
    /// Whether the range's first row is the header, whose cells name the columns.
    pub has_header: bool,
    /// One per column of the range, left to right.
    pub columns: Vec<TableColumnView>,
    pub style: TableStyle,
}

/// A table's column, as listed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct TableColumnView {
    /// With a header, its header cell's value as text: "Column N" when that is empty (N
    /// counted from 1), and ` 2`, ` 3`... added to a name an earlier column has. Without a
    /// header, the name kept for it.
    pub name: String,
    pub column_type: ColumnType,
}

/// What a table's column holds, as Sheets' column types: what the app shows, formats and
/// offers for its cells. `auto` is Sheets' "None": no type.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ColumnType {
    #[default]
    Auto,
    Text,
    Number,
    Percent,
    Currency,
    Date,
    Time,
    DateTime,
    Duration,
    /// TRUE and FALSE, shown as checkboxes.
    Checkbox,
    /// One of the options, picked from a list.
    Dropdown {
        options: Vec<DropdownOption>,
    },
    /// A number of stars, 0 to 5.
    Rating,
}

const COLUMN_TYPE_VARIANTS: &[&str] = &[
    "auto", "text", "number", "percent", "currency", "date", "time", "dateTime", "duration",
    "checkbox", "dropdown", "rating",
];

impl ColumnType {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        if kind == "dropdown" {
            return usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "options" => options: Vec<DropdownOption> },
                Self::Dropdown { options }
            );
        }
        let unit = match kind.as_str() {
            "auto" => Self::Auto,
            "text" => Self::Text,
            "number" => Self::Number,
            "percent" => Self::Percent,
            "currency" => Self::Currency,
            "date" => Self::Date,
            "time" => Self::Time,
            "dateTime" => Self::DateTime,
            "duration" => Self::Duration,
            "checkbox" => Self::Checkbox,
            "rating" => Self::Rating,
            other => {
                return Err(serde::de::Error::unknown_variant(
                    other,
                    COLUMN_TYPE_VARIANTS,
                ));
            }
        };
        usual_base::de_map!(obj, Self, deny("type"), {}, unit)
    }
}

impl<'de> Deserialize<'de> for ColumnType {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// One choice of a dropdown column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DropdownOption {
    pub value: String,
    /// The chip's colour, `#rrggbb`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
}

impl TableStyle {
    pub(crate) fn filter_range(&self, range: Range) -> Range {
        Range {
            end_row: if self.total_row == Some(true) && range.end_row > range.start_row {
                range.end_row - 1
            } else {
                range.end_row
            },
            ..range
        }
    }

    pub(crate) fn normalize(&mut self) -> Result<(), Error> {
        if let Some(color) = &mut self.color {
            normalize_color(color)?;
        }
        if let Some(preset) = self.preset {
            preset.check()?;
        }
        Ok(())
    }
}

/// How a table looks.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableStyle {
    /// The table's colour, `#rrggbb`, from which the app draws its header and bands; the
    /// app's default colour when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub preset: Option<crate::TableStylePreset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub show_row_stripes: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub show_column_stripes: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub show_first_column: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub show_last_column: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub filter_button: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub total_row: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cleared: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub alt_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub alt_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub saved_totals: Option<Vec<String>>,
}

/// Excel's limit for a table's name, so that every table can be saved as one.
const MAX_TABLE_NAME_LEN: usize = 255;
/// The longest name a column keeps.
const MAX_COLUMN_NAME_LEN: usize = 255;
/// The most options a dropdown column has.
const MAX_OPTIONS: usize = 1000;

/// A table name is one a formula could refer to (`Table1[Column]`), as Excel requires: a
/// letter or `_` first, then letters, digits, `_` and `.`, and not a cell's address.
pub(crate) fn check_table_name(name: &str) -> Result<(), Error> {
    let invalid = |reason| Error::InvalidTableName {
        name: name.to_owned(),
        reason,
    };
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return Err(invalid("it is empty"));
    };
    if name.chars().count() > MAX_TABLE_NAME_LEN {
        return Err(invalid("it is longer than 255 characters"));
    }
    if !(first.is_alphabetic() || first == '_') {
        return Err(invalid("it does not start with a letter or _"));
    }
    if !chars.all(|c| c.is_alphanumeric() || c == '_' || c == '.') {
        return Err(invalid(
            "it has a character other than letters, digits, _ and .",
        ));
    }
    let upper = name.to_ascii_uppercase();
    let r1c1 = upper.strip_prefix('R').is_some_and(|rest| {
        let rest = rest.trim_start_matches(|c: char| c.is_ascii_digit());
        rest.is_empty()
            || rest
                .strip_prefix('C')
                .is_some_and(|n| n.chars().all(|c| c.is_ascii_digit()))
    }) || upper
        .strip_prefix('C')
        .is_some_and(|n| n.chars().all(|c| c.is_ascii_digit()));
    if crate::CellRef::from_a1(name).is_ok()
        || matches!(
            crate::CellRef::from_a1(name),
            Err(Error::OutOfBounds { .. })
        )
        || r1c1
    {
        return Err(invalid("it is a cell's address"));
    }
    if upper == "TRUE" || upper == "FALSE" {
        return Err(invalid("it is a boolean"));
    }
    Ok(())
}

fn check_column_name(name: &str) -> Result<(), Error> {
    if name.trim().is_empty() || name.chars().count() > MAX_COLUMN_NAME_LEN {
        return Err(Error::InvalidTable(
            "a column's name is 1 to 255 characters",
        ));
    }
    Ok(())
}

impl ColumnType {
    fn normalize(&mut self) -> Result<(), Error> {
        if let Self::Dropdown { options } = self {
            if options.len() > MAX_OPTIONS {
                return Err(Error::InvalidTable("a dropdown has at most 1000 options"));
            }
            for option in options.iter_mut() {
                if option.value.trim().is_empty() || option.value.chars().count() > MAX_INPUT_LEN {
                    return Err(Error::InvalidTable(
                        "a dropdown's option is not empty and fits in a cell",
                    ));
                }
                if let Some(color) = &mut option.color {
                    normalize_color(color)?;
                }
            }
            for (i, option) in options.iter().enumerate() {
                if options[..i].iter().any(|o| o.value == option.value) {
                    return Err(Error::InvalidTable("a dropdown's options are different"));
                }
            }
        }
        Ok(())
    }
}

impl Table {
    /// A new column, for a range that grows: named, without a header, by the first free
    /// "Column N".
    pub(crate) fn new_column(&self, taken: &[TableColumn]) -> TableColumn {
        TableColumn {
            name: (!self.has_header).then(|| {
                (1..=taken.len() + self.columns.len() + 1)
                    .map(|n| format!("Column {n}"))
                    .find(|name| {
                        !taken.iter().chain(&self.columns).any(|c| {
                            c.name
                                .as_ref()
                                .is_some_and(|c| c.eq_ignore_ascii_case(name))
                        })
                    })
                    .expect("a free column name")
            }),
            column_type: ColumnType::Auto,
            imported_header: None,
        }
    }

    /// The columns for a new range: those it keeps, and new ones (all new for a new table,
    /// which has none yet).
    fn columns_for(&self, range: Range) -> Vec<TableColumn> {
        let mut columns = Vec::new();
        for col in range.start_col..=range.end_col {
            let kept = col
                .checked_sub(self.range.start_col)
                .and_then(|i| self.columns.get(i as usize));
            let column = match kept {
                Some(column) => column.clone(),
                None => self.new_column(&columns),
            };
            columns.push(column);
        }
        columns
    }
}

/// Where a table is: its sheet and its place in the sheet's tables.
#[derive(Clone, Copy)]
struct Found {
    sheet: usize,
    table: usize,
}

impl Workbook {
    fn find_table(&self, id: &str) -> Result<Found, Error> {
        self.sheets
            .iter()
            .enumerate()
            .find_map(|(sheet, data)| {
                data.objects
                    .tables
                    .iter()
                    .position(|t| t.id == id)
                    .map(|table| Found { sheet, table })
            })
            .ok_or_else(|| Error::UnknownObject {
                kind: "table",
                id: id.to_owned(),
            })
    }

    fn table(&self, found: Found) -> &Table {
        &self.sheets[found.sheet].objects.tables[found.table]
    }

    fn table_mut(&mut self, found: Found) -> &mut Table {
        &mut self.sheets[found.sheet].objects.tables[found.table]
    }

    pub(crate) fn check_new_table_id(&self, id: &str) -> Result<(), Error> {
        check_id(id)?;
        if self.find_table(id).is_ok() {
            return Err(Error::DuplicateId {
                kind: "table",
                id: id.to_owned(),
            });
        }
        Ok(())
    }

    /// Whether a table other than `except` has the name, without case.
    pub(crate) fn table_name_taken(&self, name: &str, except: Option<&str>) -> bool {
        let folded = name.to_lowercase();
        // A table's name is the workbook's: no defined name of any scope may share it.
        self.formulas.names.keys().any(|(name, _)| *name == folded)
            || self.sheets.iter().any(|s| {
                s.objects
                    .tables
                    .iter()
                    .any(|t| Some(t.id.as_str()) != except && t.name.eq_ignore_ascii_case(name))
            })
    }

    fn check_table_name(&self, name: &str, except: Option<&str>) -> Result<(), Error> {
        check_table_name(name)?;
        if self.table_name_taken(name, except) {
            return Err(Error::DuplicateTableName(name.to_owned()));
        }
        Ok(())
    }

    /// A table's range is on its sheet, holds no merged cells and overlaps no other table.
    fn check_table_range(
        &self,
        sheet: usize,
        range: Range,
        except: Option<&str>,
    ) -> Result<(), Error> {
        range.check()?;
        let data = &self.sheets[sheet];
        if !data.bounds().contains(range) {
            return Err(Error::Bounds("a table's range must be on the sheet"));
        }
        if data.merges.iter().any(|m| m.intersection(range).is_some()) {
            return Err(Error::InvalidTable("a table cannot hold merged cells"));
        }
        if data
            .objects
            .tables
            .iter()
            .any(|t| Some(t.id.as_str()) != except && t.range.intersection(range).is_some())
        {
            return Err(Error::InvalidTable("tables cannot overlap"));
        }
        Ok(())
    }

    pub(super) fn add_table(
        &mut self,
        sheet: &str,
        id: String,
        range: Range,
        name: String,
        has_header: bool,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        self.check_new_table_id(&id)?;
        self.check_table_name(&name, None)?;
        self.check_table_range(index, range, None)?;
        let mut table = Table {
            id,
            name,
            range,
            has_header,
            columns: Vec::new(),
            style: TableStyle::default(),
        };
        table.columns = table.columns_for(range);
        self.sheets[index].objects.tables.push(table);
        Ok(())
    }

    pub(super) fn remove_table(&mut self, id: &str, convert: bool) -> Result<(), Error> {
        let found = self.find_table(id)?;
        if convert {
            self.convert_table_references(found)?;
        }
        self.sheets[found.sheet].objects.tables.remove(found.table);
        if convert {
            self.formulas.reindex(&self.sheets);
        }
        Ok(())
    }

    fn convert_table_references(&mut self, found: Found) -> Result<(), Error> {
        let sheet = &self.sheets[found.sheet];
        let table = self.table(found);
        let names = self.column_names(found.sheet, table);
        let sheet_name = &sheet.name;
        let sheet_id = &sheet.id;
        let rewrite = |input: &str, own_sheet: bool, at| {
            converted_input(
                input,
                table,
                &names,
                at,
                (!own_sheet).then_some(sheet_name.as_str()),
            )
        };
        let definitions = self.names_after_reference_move(
            sheet_id,
            |definition| {
                rewrite(
                    &definition.refers_to,
                    definition.sheet == *sheet_id,
                    definition.anchor.unwrap_or(CellRef { row: 0, col: 0 }),
                )
            },
            |_| None,
        )?;
        let mut changed = Vec::new();
        for (index, sheet) in self.sheets.iter().enumerate() {
            for (&at, input) in sheet
                .cells
                .iter()
                .filter(|(_, input)| input.starts_with('='))
            {
                if let Some(input) = rewrite(input, index == found.sheet, at) {
                    let len = input.chars().count();
                    if len > MAX_INPUT_LEN {
                        return Err(Error::InputTooLong { len });
                    }
                    changed.push((index, at, input));
                }
            }
        }
        let range = Range {
            end_row: table.range.end_row - u32::from(table.style.total_row == Some(true)),
            ..table.range
        };
        let sheet = &mut self.sheets[found.sheet];
        if sheet
            .objects
            .filter
            .as_ref()
            .is_some_and(|filter| filter.range == range)
        {
            sheet.objects.filter = None;
        }
        for (index, at, input) in changed {
            self.sheets[index].cached.remove(&at);
            self.sheets[index].cells.insert(at, input.into());
        }
        self.update_name_references(definitions);
        Ok(())
    }

    pub(crate) fn unique_header_input(&self, sheet: usize, at: CellRef, input: String) -> String {
        let Some(table) = self.sheets[sheet].objects.tables.iter().find(|table| {
            table.has_header && table.range.start_row == at.row && table.range.has(at)
        }) else {
            return input;
        };
        let names = self.column_names(sheet, table);
        let column = (at.col - table.range.start_col) as usize;
        let base = input.strip_prefix('\'').unwrap_or(&input).trim();
        let taken = |name: &str| {
            names
                .iter()
                .enumerate()
                .any(|(index, used)| index != column && used.eq_ignore_ascii_case(name))
        };
        if !base.is_empty() && taken(base) {
            return (2..=names.len() + 2)
                .map(|suffix| format!("{base}{suffix}"))
                .find(|name| !taken(name))
                .expect("a free column name");
        }
        input
    }

    pub(super) fn rename_table(&mut self, id: &str, name: String) -> Result<(), Error> {
        let found = self.find_table(id)?;
        self.check_table_name(&name, Some(id))?;
        let old = std::mem::replace(&mut self.table_mut(found).name, name.clone());
        self.follow_rename(&Rename::Table { old, new: name });
        Ok(())
    }

    pub(super) fn resize_table(&mut self, id: &str, range: Range) -> Result<(), Error> {
        let found = self.find_table(id)?;
        self.check_table_range(found.sheet, range, Some(id))?;
        let table = self.table_mut(found);
        table.columns = table.columns_for(range);
        table.range = range;
        Ok(())
    }

    pub(super) fn set_table_column(
        &mut self,
        id: &str,
        column: u32,
        name: Option<String>,
        column_type: Option<ColumnType>,
    ) -> Result<(), Error> {
        let found = self.find_table(id)?;
        let table = self.table(found);
        if column as usize >= table.columns.len() {
            return Err(Error::InvalidTable("the table has no such column"));
        }
        let column_type = column_type
            .map(|mut t| t.normalize().map(|()| t))
            .transpose()?;
        if let Some(name) = &name {
            check_column_name(name)?;
            let names = self.column_names(found.sheet, table);
            if names
                .iter()
                .enumerate()
                .any(|(i, n)| i != column as usize && n.eq_ignore_ascii_case(name))
            {
                return Err(Error::InvalidTable("another column has the name"));
            }
        }
        if let Some(name) = name {
            if table.has_header {
                // The header cell is the name: setting the name types it there.
                let (sheet, row, col) = (
                    self.sheets[found.sheet].id.clone(),
                    table.range.start_row,
                    table.range.start_col + column,
                );
                self.set_cell(&sheet, row, col, name)?;
            } else {
                let table = self.table_mut(found);
                let old = table.columns[column as usize].name.replace(name.clone());
                let table = table.name.clone();
                if let Some(old) = old {
                    self.follow_rename(&Rename::Column {
                        table,
                        old,
                        new: name,
                    });
                }
            }
        }
        if let Some(column_type) = column_type {
            self.table_mut(found).columns[column as usize].column_type = column_type;
        }
        Ok(())
    }

    #[cfg(feature = "files")]
    pub(crate) fn import_table_header(
        &mut self,
        id: &str,
        column: u32,
        name: String,
    ) -> Result<(), Error> {
        let found = self.find_table(id)?;
        let range = self.table(found).range;
        let at = CellRef {
            row: range.start_row,
            col: range.start_col + column,
        };
        let input = self.sheets[found.sheet]
            .cells
            .get(&at)
            .map(crate::cell::CellStr::to_string_owned);
        let text = input.as_deref().unwrap_or_default();
        if text.strip_prefix('\'').unwrap_or(text).trim() != name {
            self.restore_imported_table_header(id, column, ImportedTableHeader { name, input })?;
        }
        Ok(())
    }

    pub(crate) fn restore_imported_table_header(
        &mut self,
        id: &str,
        column: u32,
        header: ImportedTableHeader,
    ) -> Result<(), Error> {
        check_column_name(&header.name)?;
        if let Some(input) = &header.input {
            crate::cell::check_input_length(input)?;
        }
        let found = self.find_table(id)?;
        let table = self.table_mut(found);
        if !table.has_header {
            return Err(Error::InvalidTable("the table has no header"));
        }
        let target = table
            .columns
            .get_mut(column as usize)
            .ok_or(Error::InvalidTable("the table has no such column"))?;
        target.imported_header = Some(header);
        Ok(())
    }

    pub(super) fn set_table_header(&mut self, id: &str, has_header: bool) -> Result<(), Error> {
        let found = self.find_table(id)?;
        let table = self.table(found);
        if table.has_header == has_header {
            return Ok(());
        }
        let names = self.column_names(found.sheet, table);
        let table = self.table_mut(found);
        table.has_header = has_header;
        for (column, name) in table.columns.iter_mut().zip(names) {
            column.name = (!has_header).then_some(name);
            column.imported_header = None;
        }
        Ok(())
    }

    pub(super) fn set_table_style(&mut self, id: &str, mut style: TableStyle) -> Result<(), Error> {
        let found = self.find_table(id)?;
        style.normalize()?;
        let totals_changed = self.table(found).style.total_row != style.total_row;
        self.table_mut(found).style = style;
        if totals_changed {
            self.formulas.tables_changed(&self.sheets);
        }
        Ok(())
    }

    /// The names of a table's columns, as listed.
    pub(crate) fn column_names(&self, sheet: usize, table: &Table) -> Vec<String> {
        column_names(table, &self.sheets[sheet], |at| self.value_at(sheet, at))
    }

    /// The names of the columns of the tables whose header row has the cell `at`.
    pub(crate) fn header_names_at(&self, sheet: usize, at: CellRef) -> Vec<(String, Vec<String>)> {
        self.sheets[sheet]
            .objects
            .tables
            .iter()
            .filter(|t| t.has_header && t.range.start_row == at.row && t.range.has(at))
            .map(|t| (t.name.clone(), self.column_names(sheet, t)))
            .collect()
    }

    /// After a header cell changed: the formulas referring to a column it renamed follow it.
    pub(crate) fn follow_header_names(&mut self, sheet: usize, before: Vec<(String, Vec<String>)>) {
        for (table, old_names) in before {
            let Some(found) = self.sheets[sheet]
                .objects
                .tables
                .iter()
                .find(|t| t.name == table)
            else {
                continue;
            };
            let new_names = self.column_names(sheet, found);
            for (old, new) in old_names.into_iter().zip(new_names) {
                if old != new {
                    self.follow_rename(&Rename::Column {
                        table: table.clone(),
                        old,
                        new,
                    });
                }
            }
        }
    }

    /// Formulas that refer to a renamed table or column are rewritten to its new name.
    pub(crate) fn follow_rename(&mut self, change: &Rename) {
        let changes = self.formulas.renamed_table_inputs(&self.sheets, change);
        let definitions_changed = self.follow_table_names(change);
        if changes.is_empty() && !definitions_changed {
            return;
        }
        for (place, input) in changes {
            self.sheets[place.sheet]
                .cells
                .insert(place.at, input.into());
        }
        self.formulas.reindex(&self.sheets);
    }
}

/// The names of a table's columns, as listed, its header cells read by `header`.
pub(crate) fn column_names(
    table: &Table,
    sheet: &crate::sheet::Sheet,
    header: impl Fn(CellRef) -> Value,
) -> Vec<String> {
    {
        let mut names: Vec<String> = Vec::with_capacity(table.columns.len());
        for (i, column) in table.columns.iter().enumerate() {
            let name = if table.has_header {
                let at = CellRef {
                    row: table.range.start_row,
                    col: table.range.start_col + i as u32,
                };
                let text = value_text(&header(at)).trim().to_owned();
                let base = if let Some(imported) = &column.imported_header
                    && sheet.cells.get(&at).map(crate::cell::CellStr::as_str)
                        == imported.input.as_deref()
                {
                    imported.name.clone()
                } else if text.is_empty() {
                    format!("Column {}", i + 1)
                } else {
                    text
                };
                let taken = |n: &str| names.iter().any(|t| t.eq_ignore_ascii_case(n));
                if taken(&base) {
                    (2..=names.len() + 2)
                        .map(|n| format!("{base} {n}"))
                        .find(|n| !taken(n))
                        .expect("a free column name")
                } else {
                    base
                }
            } else {
                column.name.clone().unwrap_or_default()
            };
            names.push(name);
        }
        names
    }
}

impl Workbook {
    /// The tables on a sheet, in the order they were added.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn tables(&self, sheet: &str) -> Result<Vec<TableView>, Error> {
        let index = self.sheet_index(sheet)?;
        Ok(self.sheets[index]
            .objects
            .tables
            .iter()
            .map(|table| TableView {
                id: table.id.clone(),
                name: table.name.clone(),
                range: table.range,
                has_header: table.has_header,
                columns: self
                    .column_names(index, table)
                    .into_iter()
                    .zip(&table.columns)
                    .map(|(name, column)| TableColumnView {
                        name,
                        column_type: column.column_type.clone(),
                    })
                    .collect(),
                style: table.style.clone(),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_name_is_one_a_formula_could_use() {
        for name in ["Table1", "_t", "Sales.2024", "Données", "RC1x", "ABCD1"] {
            assert_eq!(check_table_name(name), Ok(()), "{name}");
        }
        for name in [
            "", "1Table", "My Table", "A1", "xfd99", "XFE1", "R", "C", "R1C1", "r2", "C3", "RC",
            "true", "a-b",
        ] {
            assert!(
                matches!(check_table_name(name), Err(Error::InvalidTableName { .. })),
                "{name}"
            );
        }
        assert!(check_table_name(&"t".repeat(256)).is_err());
    }
}
