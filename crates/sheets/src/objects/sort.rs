//! Sorting a range by rows or columns.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::formula::{Place, translate_sorted};
use crate::range::{Region, Regions};
use crate::sheet::Sheet;
use crate::{
    CellRef, Change, DataAxis, Error, MAX_INPUT_LEN, NumberFormatKind, Range, RuleIcon, Value,
    Workbook, translate_formula,
};

/// One column to sort by. Later keys decide between rows the earlier ones find equal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SortKey {
    /// The sheet's column (not the column's place in the range).
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub column: u32,
    /// A to Z (smallest first); false for Z to A.
    pub ascending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum DataSortOrder {
    Values {
        ascending: bool,
    },
    CellColor {
        color: Option<String>,
        first: bool,
    },
    FontColor {
        color: Option<String>,
        first: bool,
    },
    Icon {
        icon: Option<RuleIcon>,
        first: bool,
    },
    /// Excel's Custom List order: values matching an entry (without case, by their value or
    /// as the cell shows it) in the list's order, reversed when not `ascending`; then the
    /// others A to Z; blanks last.
    CustomList {
        list: Vec<String>,
        ascending: bool,
    },
}

impl DataSortOrder {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "values" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "ascending" => ascending: bool },
                Self::Values { ascending }
            ),
            "cellColor" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { opt "color" => color: String, req "first" => first: bool },
                Self::CellColor { color, first }
            ),
            "fontColor" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { opt "color" => color: String, req "first" => first: bool },
                Self::FontColor { color, first }
            ),
            "icon" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { opt "icon" => icon: RuleIcon, req "first" => first: bool },
                Self::Icon { icon, first }
            ),
            "customList" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "list" => list: Vec<String>, req "ascending" => ascending: bool },
                Self::CustomList { list, ascending }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["values", "cellColor", "fontColor", "icon", "customList"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for DataSortOrder {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// Excel's limits for a custom list, kept here for a sort's: entries and their length.
const MAX_LIST_ENTRIES: usize = 255;
const MAX_LIST_ENTRY_LEN: usize = 255;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct DataSortKey {
    /// The worksheet column for a row sort, or worksheet row for a column sort.
    pub index: u32,
    pub order: DataSortOrder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DataSortOptions {
    pub axis: DataAxis,
    pub keys: Vec<DataSortKey>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub has_header: bool,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub case_sensitive: bool,
}

/// Zero-allocation case-insensitive text comparison matching `x.to_lowercase().cmp(&y.to_lowercase())`.
fn cmp_lower(x: &str, y: &str) -> Ordering {
    if x.is_ascii() && y.is_ascii() {
        for (a, b) in x.bytes().zip(y.bytes()) {
            let ord = a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase());
            if ord.is_ne() {
                return ord;
            }
        }
        return x.len().cmp(&y.len());
    }
    x.chars()
        .flat_map(char::to_lowercase)
        .cmp(y.chars().flat_map(char::to_lowercase))
}

/// Empty values sort last in either direction.
fn compare(a: &Value, b: &Value, ascending: bool, case_sensitive: bool) -> Ordering {
    let rank = |v: &Value| match v {
        Value::Number(_) => 0,
        Value::Text(t) if !t.is_empty() => 1,
        Value::Bool(_) => 2,
        Value::Error(_) => 3,
        Value::Text(_) | Value::Empty => 4,
    };
    let (ra, rb) = (rank(a), rank(b));
    if ra == 4 || rb == 4 {
        return ra.cmp(&rb);
    }
    let order = ra.cmp(&rb).then_with(|| match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.total_cmp(y),
        (Value::Text(x), Value::Text(y)) => {
            let primary = cmp_lower(x, y);
            if case_sensitive {
                primary.then_with(|| y.cmp(x))
            } else {
                primary
            }
        }
        (Value::Bool(x), Value::Bool(y)) => x.cmp(y),
        _ => Ordering::Equal,
    });
    if ascending { order } else { order.reverse() }
}

impl Workbook {
    pub(super) fn sort_range(
        &mut self,
        sheet: &str,
        range: Range,
        keys: &[SortKey],
        has_header: bool,
    ) -> Result<(), Error> {
        let keys = keys
            .iter()
            .map(|k| DataSortKey {
                index: k.column,
                order: DataSortOrder::Values {
                    ascending: k.ascending,
                },
            })
            .collect();
        self.sort_lines(
            sheet,
            range,
            &DataSortOptions {
                axis: DataAxis::Rows,
                keys,
                has_header,
                case_sensitive: false,
            },
        )
    }

    pub(crate) fn sort_data(
        &mut self,
        sheet: &str,
        range: Range,
        mut options: DataSortOptions,
    ) -> Result<(), Error> {
        range.check()?;
        if options.keys.len() > 64 {
            return Err(Error::InvalidData("a data sort can have up to 64 levels"));
        }
        let height = options.axis.orient(range).end_row - options.axis.orient(range).start_row + 1;
        if u64::from(height) * options.keys.len() as u64 > 2_000_000 {
            return Err(Error::InvalidData(
                "the sort can read up to two million key cells",
            ));
        }
        for key in &mut options.keys {
            if let DataSortOrder::CustomList { list, .. } = &key.order
                && (list.is_empty()
                    || list.len() > MAX_LIST_ENTRIES
                    || list.iter().any(|entry| {
                        entry.trim().is_empty() || entry.chars().count() > MAX_LIST_ENTRY_LEN
                    }))
            {
                return Err(Error::InvalidData(
                    "a custom list needs from one to 255 entries of up to 255 characters",
                ));
            }
            if let DataSortOrder::CellColor {
                color: Some(color), ..
            }
            | DataSortOrder::FontColor {
                color: Some(color), ..
            } = &mut key.order
            {
                crate::format::normalize_color(color)?;
            }
        }
        self.sort_lines(sheet, range, &options)
    }

    fn sort_lines(
        &mut self,
        sheet: &str,
        range: Range,
        options: &DataSortOptions,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let data = &self.sheets[index];
        let axis = options.axis;
        range.check()?;
        if !data.bounds().contains(range) {
            return Err(Error::Bounds("the range to sort must be on the sheet"));
        }
        let oriented = axis.orient(range);
        if options.keys.is_empty()
            || options
                .keys
                .iter()
                .any(|key| !(oriented.start_col..=oriented.end_col).contains(&key.index))
        {
            return Err(Error::InvalidFilter("a sort needs keys within the range"));
        }
        if axis == DataAxis::Columns
            && (options.has_header
                || data
                    .objects
                    .tables
                    .iter()
                    .any(|table| table.range.intersection(range).is_some()))
        {
            return Err(Error::InvalidData(
                "a horizontal sort does not take a header flag and cannot cross a table",
            ));
        }
        let first = oriented.start_row + u32::from(options.has_header);
        if first > oriented.end_row {
            return Ok(());
        }
        // Only the used part sorts: the empty lines after it would stay last anyway.
        let Some(used) = self.clip_to_used(index, range) else {
            return Ok(());
        };
        let oriented = Range {
            end_col: oriented.end_col,
            ..axis.orient(used)
        };
        if first > oriented.end_row {
            return Ok(());
        }
        let block = Range {
            start_row: first,
            ..oriented
        };
        check_merges(data, block, axis)?;
        let values = options
            .keys
            .iter()
            .map(|key| self.sort_key_values(sheet, index, block, axis, key))
            .collect::<Result<Vec<_>, _>>()?;
        let places = options
            .keys
            .iter()
            .zip(&values)
            .map(|(key, values)| self.list_places(sheet, block, axis, key, values))
            .collect::<Result<Vec<_>, _>>()?;
        let mut lines: Vec<u32> = (first..=block.end_row).collect();
        usual_base::sort::sort_by(&mut lines, |&a, &b| {
            options
                .keys
                .iter()
                .zip(values.iter().zip(&places))
                .map(|(key, (values, places))| {
                    let (left, right) = ((a - first) as usize, (b - first) as usize);
                    let (a, b) = (&values[left], &values[right]);
                    let ascending = match key.order {
                        DataSortOrder::Values { ascending }
                        | DataSortOrder::CustomList { ascending, .. } => ascending,
                        _ => true,
                    };
                    match places.as_ref().map(|places| (places[left], places[right])) {
                        Some((Some(first), Some(second))) => {
                            if ascending {
                                first.cmp(&second)
                            } else {
                                second.cmp(&first)
                            }
                        }
                        Some((Some(_), None)) => Ordering::Less,
                        Some((None, Some(_))) => Ordering::Greater,
                        // The values not in the list follow it, A to Z.
                        Some((None, None)) => compare(a, b, true, options.case_sensitive),
                        None => compare(a, b, ascending, options.case_sensitive),
                    }
                })
                .find(|order| order.is_ne())
                .unwrap_or(Ordering::Equal)
        });
        if lines.iter().copied().eq(first..=block.end_row) {
            return Ok(());
        }
        let destinations = destinations(block, &lines);
        self.relocate_data(index, block, axis, &destinations, true)
    }

    fn sort_key_values(
        &self,
        sheet: &str,
        index: usize,
        block: Range,
        axis: DataAxis,
        key: &DataSortKey,
    ) -> Result<Vec<Value>, Error> {
        if matches!(
            key.order,
            DataSortOrder::Values { .. } | DataSortOrder::CustomList { .. }
        ) {
            return Ok((block.start_row..=block.end_row)
                .map(|line| self.value_at(index, axis.cell(line, key.index)))
                .collect());
        }
        let data = &self.sheets[index];
        let effective: BTreeMap<_, _> = if data.objects.conditional_rules.is_empty() {
            BTreeMap::new()
        } else {
            let strip = axis.orient(Range {
                start_col: key.index,
                end_col: key.index,
                ..block
            });
            self.conditional_formats(sheet, strip)?
                .into_iter()
                .map(|item| {
                    (
                        CellRef {
                            row: item.row,
                            col: item.col,
                        },
                        item,
                    )
                })
                .collect()
        };
        Ok((block.start_row..=block.end_row)
            .map(|line| {
                let at = axis.cell(line, key.index);
                let direct = data.formats.get(at).map(|&id| self.styles.get(id));
                let conditional = effective.get(&at);
                let (matched, first) = match &key.order {
                    DataSortOrder::CellColor { color, first } => {
                        let actual = effective_color(
                            direct.and_then(|format| format.fill_color.as_deref()),
                            conditional.map(|item| &item.format.fill_color),
                        );
                        (actual == color.as_deref(), *first)
                    }
                    DataSortOrder::FontColor { color, first } => {
                        let actual = effective_color(
                            direct.and_then(|format| format.text_color.as_deref()),
                            conditional.map(|item| &item.format.text_color),
                        );
                        (actual == color.as_deref(), *first)
                    }
                    DataSortOrder::Icon { icon, first } => (
                        conditional.and_then(|item| item.icon.as_ref()) == icon.as_ref(),
                        *first,
                    ),
                    DataSortOrder::Values { .. } | DataSortOrder::CustomList { .. } => {
                        unreachable!("handled before reading appearances")
                    }
                };
                Value::Bool(matched != first)
            })
            .collect())
    }

    /// For a custom list key, each line's place in the list, if its value or what its cell
    /// shows is an entry of it (without case).
    fn list_places(
        &self,
        sheet: &str,
        block: Range,
        axis: DataAxis,
        key: &DataSortKey,
        values: &[Value],
    ) -> Result<Option<Vec<Option<usize>>>, Error> {
        let DataSortOrder::CustomList { list, .. } = &key.order else {
            return Ok(None);
        };
        let entries: std::collections::HashMap<String, usize> = list
            .iter()
            .enumerate()
            .rev()
            .map(|(place, entry)| (entry.trim().to_lowercase(), place))
            .collect();
        let mut places = Vec::with_capacity(values.len());
        for (line, value) in (block.start_row..=block.end_row).zip(values) {
            let found = match value {
                Value::Empty | Value::Error(_) => None,
                Value::Number(_) => {
                    let at = axis.cell(line, key.index);
                    // A date shown as a month or day name is sorted by that name.
                    let shown = self.cell(sheet, at.row, at.col)?.map(|cell| cell.display);
                    shown
                        .and_then(|text| entries.get(&text.trim().to_lowercase()).copied())
                        .or_else(|| {
                            entries
                                .get(&crate::objects::value_text(value).to_lowercase())
                                .copied()
                        })
                }
                value => entries
                    .get(&crate::objects::value_text(value).trim().to_lowercase())
                    .copied(),
            };
            places.push(found);
        }
        Ok(Some(places))
    }

    /// Later rows whose selected displayed values duplicate an earlier row.
    ///
    /// # Errors
    /// Returns an error if the sheet, range, or selected columns are invalid.
    pub fn duplicate_rows(
        &self,
        sheet: &str,
        range: Range,
        columns: &[u32],
        has_header: bool,
    ) -> Result<Vec<u32>, Error> {
        let data = self.sheet(sheet)?;
        range.check()?;
        if !data.bounds().contains(range)
            || columns.is_empty()
            || columns
                .iter()
                .any(|col| !(range.start_col..=range.end_col).contains(col))
        {
            return Err(Error::InvalidData(
                "remove duplicates needs key columns inside a worksheet range",
            ));
        }
        let range = if data
            .objects
            .tables
            .iter()
            .any(|t| t.range == range || t.style.filter_range(t.range) == range)
        {
            Some(range)
        } else {
            self.clip_to_used(self.sheet_index(sheet)?, range)
        };
        let Some(range) = range else {
            return Ok(Vec::new());
        };
        let first = range.start_row + u32::from(has_header);
        if u64::from((range.end_row + 1).saturating_sub(first)) * columns.len() as u64 > 2_000_000 {
            return Err(Error::InvalidData(
                "remove duplicates can read up to two million key cells",
            ));
        }
        let mut seen = std::collections::HashSet::new();
        let mut duplicates = Vec::new();
        for row in first..=range.end_row {
            let values = columns
                .iter()
                .map(|&col| {
                    self.cell(sheet, row, col).map(|cell| {
                        cell.map_or_else(String::new, |cell| cell.display.to_lowercase())
                    })
                })
                .collect::<Result<Vec<_>, _>>()?;
            if !seen.insert(values) {
                duplicates.push(row);
            }
        }
        Ok(duplicates)
    }

    pub(crate) fn remove_duplicates(
        &mut self,
        sheet: &str,
        range: Range,
        columns: &[u32],
        has_header: bool,
    ) -> Result<(), Error> {
        let removed = self.duplicate_rows(sheet, range, columns, has_header)?;
        let index = self.sheet_index(sheet)?;
        let data = &self.sheets[index];
        let table = data
            .objects
            .tables
            .iter()
            .position(|table| table.range.intersection(range).is_some());
        if table.is_some_and(|at| {
            data.objects.tables[at].range != range
                || data.objects.tables[at].has_header != has_header
        }) {
            return Err(Error::InvalidData(
                "select the whole table with its header setting to remove its duplicates",
            ));
        }
        if removed.is_empty() {
            return Ok(());
        }
        let range = if table.is_some() {
            range
        } else {
            self.clip_to_used(index, range).unwrap_or(range)
        };
        let block = Range {
            start_row: range.start_row + u32::from(has_header),
            ..range
        };
        check_merges(data, block, DataAxis::Rows)?;
        let kept: Vec<_> = (block.start_row..=block.end_row)
            .filter(|row| removed.binary_search(row).is_err())
            .collect();
        self.relocate_data(
            index,
            block,
            DataAxis::Rows,
            &destinations(block, &kept),
            false,
        )?;
        if let Some(at) = table {
            let table = &mut self.sheets[index].objects.tables[at];
            table.range.end_row = block.start_row + kept.len() as u32 - 1;
            self.formulas.tables_changed(&self.sheets);
            self.refresh_pivot_sources();
        }
        Ok(())
    }

    fn relocate_data(
        &mut self,
        index: usize,
        block: Range,
        axis: DataAxis,
        destinations: &[Option<u32>],
        sorting: bool,
    ) -> Result<(), Error> {
        let to = |line: u32| destinations[(line - block.start_row) as usize];
        let area = axis.orient(block);
        let data = &self.sheets[index];
        let mut rewritten = BTreeMap::new();
        let mut inherited_formats = Vec::new();
        for (at, input) in data.cells.formulas_in_range(area) {
            if let Some(dest) = relocate_cell(area, axis, &to, at) {
                let place = Place { sheet: index, at };
                if sorting
                    && dest != at
                    && data
                        .formats
                        .get(at)
                        .and_then(|&id| self.styles.get(id).number_format.as_ref())
                        .is_none_or(|f| f.kind == NumberFormatKind::Automatic)
                    && matches!(self.formulas.formula_value(place), Value::Number(_))
                    && let Some(format) =
                        self.formulas
                            .inherited_format(&self.sheets, &self.styles, place)
                {
                    inherited_formats.push((dest, format));
                }

                let rows = i64::from(dest.row) - i64::from(at.row);
                let cols = i64::from(dest.col) - i64::from(at.col);
                let moved = if sorting {
                    translate_sorted(input, rows, cols, &data.name)
                } else {
                    translate_formula(input, rows, cols)
                };
                let len = moved.chars().count();
                if len > MAX_INPUT_LEN {
                    return Err(Error::InputTooLong { len });
                }
                if moved != input {
                    rewritten.insert(at, moved);
                }
            }
        }
        let mut formula_places: Vec<Place> = self.sheets[index]
            .cells
            .formulas_in_range(block)
            .map(|(at, _)| Place { sheet: index, at })
            .collect();
        self.sheets[index].relocate_lines(block, axis, &to, rewritten);
        formula_places.extend(
            self.sheets[index]
                .cells
                .formulas_in_range(block)
                .map(|(at, _)| Place { sheet: index, at }),
        );
        usual_base::sort::sort(&mut formula_places);
        formula_places.dedup();
        let block_area = crate::formula::Area {
            sheet: index,
            first: CellRef {
                row: block.start_row,
                col: block.start_col,
            },
            last: CellRef {
                row: block.end_row,
                col: block.end_col,
            },
        };
        self.formulas
            .batch_edit(&self.sheets, &formula_places, &[block_area]);
        // A moved formula keeps its number format when its rewritten references would change it.
        for (at, number_format) in inherited_formats {
            let place = Place { sheet: index, at };
            if self
                .formulas
                .inherited_format(&self.sheets, &self.styles, place)
                .as_ref()
                == Some(&number_format)
            {
                continue;
            }
            let formats = &mut self.sheets[index].formats;
            let mut format = formats
                .get(at)
                .map(|&id| self.styles.get(id).clone())
                .unwrap_or_default();
            format.number_format = Some(number_format);
            let style_id = self.styles.intern(format);
            formats.set(
                Range {
                    start_row: at.row,
                    end_row: at.row,
                    start_col: at.col,
                    end_col: at.col,
                },
                Some(style_id),
            );
        }
        Ok(())
    }

    pub(super) fn sort_filter(
        &mut self,
        sheet: &str,
        column: u32,
        ascending: bool,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let range = self.sheets[index]
            .objects
            .filter
            .as_ref()
            .ok_or(Error::NoFilter)?
            .range;
        let key = SortKey { column, ascending };
        self.sort_range(sheet, range, &[key], true)?;
        if let Some(filter) = &mut self.sheets[index].objects.filter {
            filter.sort = Some(key);
        }
        Ok(())
    }

    pub(crate) fn reapply_filter(&mut self, sheet: &str) -> Result<(), Error> {
        let filter = self
            .sheet(sheet)?
            .objects
            .filter
            .as_ref()
            .ok_or(Error::NoFilter)?;
        if let Some(key) = filter.sort {
            self.sort_filter(sheet, key.column, key.ascending)?;
        }
        Ok(())
    }
}

fn effective_color<'a>(
    direct: Option<&'a str>,
    patch: Option<&'a Change<String>>,
) -> Option<&'a str> {
    match patch {
        Some(Change::Set(color)) => Some(color),
        Some(Change::Clear) => None,
        _ => direct,
    }
}

fn destinations(block: Range, sources: &[u32]) -> Vec<Option<u32>> {
    let mut dest = vec![None; (block.end_row - block.start_row + 1) as usize];
    for (i, &source) in sources.iter().enumerate() {
        dest[(source - block.start_row) as usize] = Some(block.start_row + i as u32);
    }
    dest
}

fn check_merges(data: &Sheet, block: Range, axis: DataAxis) -> Result<(), Error> {
    if data
        .merges
        .iter()
        .copied()
        .map(|merge| axis.orient(merge))
        .any(|m| {
            m.intersection(block).is_some() && (m.start_row != m.end_row || !block.contains(m))
        })
    {
        return Err(Error::InvalidFilter(
            "a range with a merge across lines, or partially contained in it, cannot be reordered",
        ));
    }
    Ok(())
}

fn relocate_cell(
    area: Range,
    axis: DataAxis,
    to: &dyn Fn(u32) -> Option<u32>,
    at: CellRef,
) -> Option<CellRef> {
    if !area.has(at) {
        return Some(at);
    }
    let internal = axis.cell(at.row, at.col);
    to(internal.row).map(|line| axis.cell(line, internal.col))
}

impl Sheet {
    /// Inputs have already been translated. The rest of the cell's contents follow the same map.
    fn relocate_lines(
        &mut self,
        block: Range,
        axis: DataAxis,
        to: &dyn Fn(u32) -> Option<u32>,
        rewritten: BTreeMap<CellRef, String>,
    ) {
        let area = axis.orient(block);
        let moved = |at: CellRef| relocate_cell(area, axis, to, at);
        // Translation has succeeded for every formula. Move the existing entries in-place
        // without re-interning unchanged strings.
        self.cells.relocate_in_range(area, moved, rewritten);
        self.objects.links = std::mem::take(&mut self.objects.links)
            .into_iter()
            .filter_map(|(at, url)| moved(at).map(|at| (at, url)))
            .collect();
        self.objects.insert.relocate_pictures(moved);
        self.objects.notes = std::mem::take(&mut self.objects.notes)
            .into_iter()
            .filter_map(|(at, text)| moved(at).map(|at| (at, text)))
            .collect();
        self.objects.comments.retain_mut(|thread| {
            let Some(at) = moved(CellRef {
                row: thread.row,
                col: thread.col,
            }) else {
                return false;
            };
            thread.row = at.row;
            thread.col = at.col;
            true
        });
        self.merges.retain_mut(|merge| {
            let m = axis.orient(*merge);
            if block.contains(m) {
                let Some(line) = to(m.start_row) else {
                    return false;
                };
                *merge = axis.orient(Range {
                    start_row: line,
                    end_row: line,
                    ..m
                });
            }
            true
        });
        usual_base::sort::sort(&mut self.merges);
        permute_lines(&mut self.formats, block, axis, to);
        let sides = Range {
            end_col: block.end_col + 1,
            ..block
        };
        let borders = if axis == DataAxis::Rows {
            &mut self.vertical
        } else {
            &mut self.horizontal
        };
        permute_lines(borders, sides, axis, to);
    }
}

fn permute_lines<T: Clone + PartialEq>(
    regions: &mut Regions<T>,
    block: Range,
    axis: DataAxis,
    to: &dyn Fn(u32) -> Option<u32>,
) {
    // A region on every line of the block, all of which stay, is the same after: a format on
    // whole columns is not cut into a piece per line.
    let permutation = (block.start_row..=block.end_row).all(|line| to(line).is_some());
    let mut pieces: Vec<Region<T>> = Vec::new();
    let mut kept = Vec::new();
    for region in regions.iter() {
        if let Some(inside) = axis.orient(region.range).intersection(block) {
            if permutation && (inside.start_row, inside.end_row) == (block.start_row, block.end_row)
            {
                kept.push(Region {
                    range: axis.orient(inside),
                    value: region.value.clone(),
                });
                continue;
            }
            let mut dst_rows: Vec<u32> =
                (inside.start_row..=inside.end_row).filter_map(to).collect();
            usual_base::sort::sort(&mut dst_rows);
            // Coalesce contiguous destination rows so uniform column formats stay as one region.
            let mut iter = dst_rows.into_iter();
            if let Some(mut run_start) = iter.next() {
                let mut run_end = run_start;
                for row in iter {
                    if row == run_end + 1 {
                        run_end = row;
                    } else {
                        pieces.push(Region {
                            range: axis.orient(Range {
                                start_row: run_start,
                                end_row: run_end,
                                ..inside
                            }),
                            value: region.value.clone(),
                        });
                        run_start = row;
                        run_end = row;
                    }
                }
                pieces.push(Region {
                    range: axis.orient(Range {
                        start_row: run_start,
                        end_row: run_end,
                        ..inside
                    }),
                    value: region.value.clone(),
                });
            }
        }
    }
    regions.set(axis.orient(block), None);
    regions.mutate_sorted(|items| {
        items.extend(pieces);
        items.extend(kept);
        usual_base::sort::sort_by_key(items, |r| r.range);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::FormulaError;

    #[test]
    fn sheets_order_numbers_text_booleans_errors_then_empty() {
        let mut values = vec![
            Value::Empty,
            Value::Bool(true),
            Value::Text("b".into()),
            Value::Error(FormulaError::Value),
            Value::Number(10.0),
            Value::Text("A".into()),
            Value::Bool(false),
            Value::Text("".into()),
            Value::Number(-1.0),
        ];
        usual_base::sort::sort_by(&mut values, |a, b| compare(a, b, true, false));
        assert_eq!(
            values,
            [
                Value::Number(-1.0),
                Value::Number(10.0),
                Value::Text("A".into()),
                Value::Text("b".into()),
                Value::Bool(false),
                Value::Bool(true),
                Value::Error(FormulaError::Value),
                Value::Empty,
                Value::Text("".into()),
            ]
        );
        usual_base::sort::sort_by(&mut values, |a, b| compare(a, b, false, false));
        assert_eq!(values[0], Value::Error(FormulaError::Value));
        assert_eq!(values[6], Value::Number(-1.0));
        assert!(matches!(values[7], Value::Empty | Value::Text(_)));
    }
}
