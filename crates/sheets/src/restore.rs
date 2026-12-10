//! Putting back what a change took away: the [`Restore`] operation, which undo applies.
//!
//! Applying a change gives back the operations that reverse it (see `reverse.rs`). Most are
//! reversed by one `Restore` holding the parts of the workbook the change altered, as they
//! were: the inputs of the cells it changed, the format rectangles it replaced, the tables or
//! charts it changed (each whole, by ID), a sheet it removed. A `Restore` puts them back
//! exactly, so that the workbook's file is again what it was.
//!
//! It is an operation like any other: checked before anything changes, refused when it does
//! not fit the workbook as it is (say, a format rectangle to take out is not there).

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::formula::Place;
use crate::layout::AxisState;
use crate::range::{Region, Regions};
use crate::sheet::Sheet;
use crate::{
    Border, CalculationMode, CellFormat, CellRef, Chart, CommentThread, ConditionalRule,
    DataValidation, DefinedName, Drawing, Error, Filter, MAX_INPUT_LEN, OutlineGroup, PageLayout,
    PivotTable, Range, Slicer, Table, Workbook,
};

/// What undo puts back: sheets a change added go, sheets it removed come back, parts of sheets
/// it changed are as they were, and so are the workbook's names, calculation mode and order of
/// sheets. Each part is put back exactly as it was kept.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Restore {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub structure_protected: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub structure_password: Option<crate::PasswordHash>,
    /// The sheets (by ID) the change added, which go.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub drop: Vec<String>,
    /// The sheets the change removed, which come back, each at its place.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub put: Vec<SheetPut>,
    /// Parts of sheets, as they were.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub sheets: Vec<SheetRestore>,
    /// The workbook's defined names, all of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub names: Option<Vec<DefinedName>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub calculation_mode: Option<CalculationMode>,
    /// The imported workbook font, null when built-in defaults are used.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "double_option"
    )]
    #[cfg_attr(feature = "tsify", tsify(optional, type = "SheetCellFormat | null"))]
    #[cfg_attr(feature = "schema", schemars(with = "Option<CellFormat>"))]
    pub xlsx_default_font: Option<Option<CellFormat>>,
    /// The sheets' IDs, in order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub order: Option<Vec<String>>,
    /// Links the workbook kept, as they were (LINK-SHEET-002).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub links: Vec<crate::DataLink>,
    /// Links the change added, which go.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub unlinks: Vec<crate::LinkPlace>,
}

/// A removed sheet, back at its place (`at`, from 0), with all it held.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetPut {
    pub id: String,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub at: u32,
    pub parts: SheetParts,
}

/// Parts of a sheet, as they were.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetRestore {
    pub sheet: String,
    pub parts: SheetParts,
}

/// The parts of a sheet a change altered, as they were. A part not given is left as it is.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetParts {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub protection: Option<crate::Protection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cached: Option<Vec<CachedCell>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub view: Option<crate::layout::WorksheetView>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
    /// The tab's colour, `null` for none.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "double_option"
    )]
    #[cfg_attr(feature = "tsify", tsify(optional, type = "string | null"))]
    #[cfg_attr(feature = "schema", schemars(with = "Option<String>"))]
    pub color: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden: Option<bool>,
    /// Cells' inputs, `null` for an empty cell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cells: Option<Vec<CellInput>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub formats: Option<RegionsRestore<CellFormat>>,
    /// The lines between rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub horizontal: Option<RegionsRestore<Border>>,
    /// The lines between columns.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub vertical: Option<RegionsRestore<Border>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub validation: Option<RegionsRestore<DataValidation>>,
    /// All of the sheet's merges.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub merges: Option<Vec<Range>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub rows: Option<AxisState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub columns: Option<AxisState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub page_layout: Option<PageLayout>,
    /// All of the sheet's outline groups.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub outlines: Option<Vec<OutlineGroup>>,
    /// Cells' links, `null` for none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub links: Option<Vec<CellText>>,
    /// Cells' notes, `null` for none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub notes: Option<Vec<CellText>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub comments: Option<ListRestore<CommentThread>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub conditional_rules: Option<ListRestore<ConditionalRule>>,
    /// The sheet's filter, `null` for none.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "double_option"
    )]
    #[cfg_attr(feature = "tsify", tsify(optional, type = "SheetFilter | null"))]
    #[cfg_attr(feature = "schema", schemars(with = "Option<Filter>"))]
    pub filter: Option<Option<Filter>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub tables: Option<ListRestore<Table>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub charts: Option<ListRestore<Chart>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub drawings: Option<ListRestore<Drawing>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub pivots: Option<ListRestore<PivotTable>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub slicers: Option<ListRestore<Slicer>>,
}

/// A cell's input, `null` when it was empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CellInput {
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub row: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub col: u32,
    #[cfg_attr(feature = "tsify", tsify(type = "string | null"))]
    pub input: Option<String>,
}

/// Last result supplied by a spreadsheet producer for a formula the engine cannot evaluate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct CachedCell {
    pub at: CellRef,
    pub value: crate::Value,
}

/// A cell's link or note, `null` when it had none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CellText {
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub row: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub col: u32,
    #[cfg_attr(feature = "tsify", tsify(type = "string | null"))]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub author: Option<String>,
}

/// Rectangles of a sheet's formats, borders or rules, put back: the ones the change made go,
/// and the ones it took away come back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegionsRestore<T> {
    /// The rectangles that go, each exactly as it is.
    pub removed: Vec<Range>,
    /// The rectangles that come back.
    pub added: Vec<Region<T>>,
}

/// Objects with IDs (tables, charts…), put back: `order` is every ID as it was, in order, and
/// `items` the objects the change altered or removed, as they were. Others stay as they are;
/// any not in `order` (the change added them) go.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListRestore<T> {
    pub order: Vec<String>,
    pub items: Vec<T>,
}

/// An object with an ID unique among its kind.
pub(crate) trait Identified {
    fn id(&self) -> &str;
}

macro_rules! identified {
    ($($t:ty),*) => {
        $(impl Identified for $t {
            fn id(&self) -> &str {
                &self.id
            }
        })*
    };
}

identified!(
    CommentThread,
    ConditionalRule,
    Table,
    Chart,
    Drawing,
    PivotTable,
    Slicer,
    OutlineGroup,
    DefinedName
);

/// `Option<Option<T>>` on the wire: absent is `None`, `null` is `Some(None)`. A part not put
/// back and a part put back as none are different things.
#[allow(clippy::option_option)]
mod double_option {
    use super::{Deserialize, Deserializer, Serialize, Serializer};

    #[allow(clippy::ref_option)] // serde's `with` takes a reference to the field.
    pub(super) fn serialize<S: Serializer, T: Serialize>(
        value: &Option<Option<T>>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        match value {
            Some(inner) => inner.serialize(serializer),
            None => serializer.serialize_none(),
        }
    }

    pub(super) fn deserialize<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
        deserializer: D,
    ) -> Result<Option<Option<T>>, D::Error> {
        Option::<T>::deserialize(deserializer).map(Some)
    }
}

/// As few cells as typing changes are worked out as typing works them out; more, or anything
fn invalid(why: &'static str) -> Error {
    Error::InvalidRestore(why)
}

impl SheetParts {
    /// Whether it puts back nothing.
    pub(crate) fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Whether putting it back may change what formulas give: their inputs, the names they
    /// refer to, the rows they skip, the tables they name.
    fn changes_values(&self) -> bool {
        self.name.is_some()
            || self.rows.is_some()
            || self.columns.is_some()
            || self.outlines.is_some()
            || self.filter.is_some()
            || self.tables.is_some()
            || self.pivots.is_some()
            || self.slicers.is_some()
    }

    /// Checks it against the sheet it is put back into, before anything changes.
    fn check(&self, sheet: &Sheet) -> Result<(), Error> {
        if let Some(policy) = &self.protection {
            policy.check()?;
        }
        if let Some(cached) = &self.cached {
            for c in cached {
                CellRef::new(c.at.row, c.at.col)?;
            }
        }
        if let Some(view) = self.view {
            view.check()?;
        }
        if let Some(name) = &self.name {
            crate::workbook::check_sheet_name_syntax(name)?;
        }
        if let Some(Some(color)) = &self.color {
            let mut normalized = color.clone();
            crate::format::normalize_color(&mut normalized)?;
            if normalized != *color {
                return Err(invalid(
                    "a tab colour to put back is not as a sheet keeps one",
                ));
            }
        }
        for cell in self.cells.iter().flatten() {
            CellRef::new(cell.row, cell.col)?;
            if let Some(input) = &cell.input {
                if input.trim().is_empty() {
                    return Err(invalid("an input to put back is empty: give null"));
                }
                let len = input.chars().count();
                if len > MAX_INPUT_LEN {
                    return Err(Error::InputTooLong { len });
                }
            }
        }
        for cell in self.links.iter().chain(&self.notes).flatten() {
            CellRef::new(cell.row, cell.col)?;
            if cell.text.as_ref().is_some_and(String::is_empty) {
                return Err(invalid("a link or note to put back is empty: give null"));
            }
        }
        for cell in self.notes.iter().flatten() {
            if let Some(author) = &cell.author {
                crate::cell::check_input_length(author)?;
                if cell.text.is_none() {
                    return Err(invalid("a missing note cannot carry an author"));
                }
            }
        }
        if self
            .links
            .iter()
            .flatten()
            .any(|cell| cell.author.is_some())
        {
            return Err(invalid("a link cannot carry a note author"));
        }
        check_region_ranges(&sheet.formats, self.formats.as_ref(), sheet.bounds())?;
        check_regions(
            &sheet.horizontal,
            self.horizontal.as_ref(),
            sheet.horizontal_bounds(),
        )?;
        check_regions(
            &sheet.vertical,
            self.vertical.as_ref(),
            sheet.vertical_bounds(),
        )?;
        check_regions(&sheet.validation, self.validation.as_ref(), sheet.bounds())?;
        for merge in self.merges.iter().flatten() {
            merge.check()?;
        }
        self.check_covered(sheet)?;
        if let Some(rows) = &self.rows {
            sheet.rows.check_state(rows)?;
        }
        if let Some(columns) = &self.columns {
            sheet.columns.check_state(columns)?;
        }
        let objects = &sheet.objects;
        check_list(&objects.comments, self.comments.as_ref())?;
        check_list(&objects.conditional_rules, self.conditional_rules.as_ref())?;
        check_list(&objects.tables, self.tables.as_ref())?;
        check_list(&objects.charts, self.charts.as_ref())?;
        check_list(&objects.insert.drawings, self.drawings.as_ref())?;
        check_list(&objects.insert.pivots, self.pivots.as_ref())?;
        check_list(&objects.insert.slicers, self.slicers.as_ref())?;
        Ok(())
    }

    /// Only a merge's top-left cell has an input (a file with one in a covered cell is
    /// refused): putting back an input under a merge, or a merge over an input, as when an
    /// undo is moved past a merge made at the same time, is refused as `merge` refuses it.
    fn check_covered(&self, sheet: &Sheet) -> Result<(), Error> {
        let merges = self.merges.as_ref().unwrap_or(&sheet.merges);
        if merges.is_empty() {
            return Ok(());
        }
        let restored: BTreeMap<CellRef, bool> = self
            .cells
            .iter()
            .flatten()
            .map(|cell| (CellRef::new(cell.row, cell.col), cell.input.is_some()))
            .filter_map(|(at, has)| at.ok().map(|at| (at, has)))
            .collect();
        let covered = |merge: &Range, at: CellRef| {
            merge.has(at) && (at.row, at.col) != (merge.start_row, merge.start_col)
        };
        for (&at, &has) in &restored {
            if has && merges.iter().any(|merge| covered(merge, at)) {
                return Err(Error::InvalidMerge);
            }
        }
        // Merges put back, over the inputs the sheet keeps.
        if self.merges.is_some() {
            for &merge in merges {
                let start = CellRef::new(merge.start_row, merge.start_col)?;
                CellRef::new(merge.end_row, merge.end_col)?;
                let kept = sheet
                    .cells
                    .range(merge)
                    .any(|(at, _)| at != start && restored.get(&at).copied() != Some(false));
                if kept {
                    return Err(Error::InvalidMerge);
                }
            }
        }
        Ok(())
    }

    /// Puts the parts back into a sheet they were checked against. Says which cells' inputs
    /// changed.
    fn put_into(
        self,
        sheet: &mut Sheet,
        styles: &mut crate::style_table::StyleTable,
    ) -> Vec<CellRef> {
        let mut cells = Vec::new();
        if let Some(policy) = self.protection {
            sheet.protection = policy;
        }
        if let Some(name) = self.name {
            sheet.name = name;
        }
        if let Some(color) = self.color {
            sheet.color = color;
        }
        if let Some(hidden) = self.hidden {
            sheet.hidden = hidden;
        }
        for cell in self.cells.into_iter().flatten() {
            let at = CellRef {
                row: cell.row,
                col: cell.col,
            };
            match cell.input {
                Some(input) => sheet.cells.insert(at, &input),
                None => sheet.cells.remove(at),
            };
            cells.push(at);
        }
        put_format_regions(&mut sheet.formats, styles, self.formats);
        put_regions(&mut sheet.horizontal, self.horizontal);
        put_regions(&mut sheet.vertical, self.vertical);
        put_regions(&mut sheet.validation, self.validation);
        if let Some(merges) = self.merges {
            sheet.merges = merges;
        }
        if let Some(rows) = self.rows {
            sheet.rows.restore(rows);
        }
        if let Some(columns) = self.columns {
            sheet.columns.restore(columns);
        }
        if let Some(cached) = self.cached {
            sheet.cached = cached.into_iter().map(|c| (c.at, c.value)).collect();
        }
        if let Some(view) = self.view {
            sheet.view = view;
        }
        if let Some(layout) = self.page_layout {
            sheet.page_layout = layout;
        }
        if let Some(outlines) = self.outlines {
            sheet.outlines = outlines;
        }
        let objects = &mut sheet.objects;
        put_texts(&mut objects.links, self.links);
        for cell in self.notes.into_iter().flatten() {
            let at = CellRef {
                row: cell.row,
                col: cell.col,
            };
            match cell.text {
                Some(text) => objects.notes.insert(
                    at,
                    crate::home::NoteContent {
                        text,
                        author: cell.author,
                    },
                ),
                None => objects.notes.remove(&at),
            };
        }
        put_list(&mut objects.comments, self.comments);
        put_list(&mut objects.conditional_rules, self.conditional_rules);
        if let Some(filter) = self.filter {
            objects.filter = filter;
        }
        put_list(&mut objects.tables, self.tables);
        put_list(&mut objects.charts, self.charts);
        put_list(&mut objects.insert.drawings, self.drawings);
        put_list(&mut objects.insert.pivots, self.pivots);
        put_list(&mut objects.insert.slicers, self.slicers);
        cells
    }
}

/// `bounds` are where the rectangles may be: the sheet's cells, or the lines between them.
fn check_regions<T>(
    regions: &Regions<T>,
    restore: Option<&RegionsRestore<T>>,
    bounds: Range,
) -> Result<(), Error> {
    check_region_ranges(regions, restore, bounds)
}

fn check_region_ranges<T, U>(
    regions: &Regions<T>,
    restore: Option<&RegionsRestore<U>>,
    bounds: Range,
) -> Result<(), Error> {
    let Some(restore) = restore else {
        return Ok(());
    };
    let mut kept: Vec<Range> = regions.iter().map(|r| r.range).collect();
    for range in &restore.removed {
        match kept.binary_search(range) {
            Ok(index) => {
                kept.remove(index);
            }
            Err(_) => return Err(invalid("a rectangle to take out is not there")),
        }
    }
    let mut added: Vec<Range> = restore.added.iter().map(|r| r.range).collect();
    if added
        .iter()
        .any(|r| r.start_row > r.end_row || r.start_col > r.end_col || !bounds.contains(*r))
    {
        return Err(invalid("a rectangle to put back is not on the sheet"));
    }
    usual_base::sort::sort(&mut added);
    for (i, range) in added.iter().enumerate() {
        let upper = kept.partition_point(|r| r.start_row <= range.end_row);
        if kept[..upper]
            .iter()
            .chain(&added[i + 1..])
            .any(|other| other.intersection(*range).is_some())
        {
            return Err(invalid("a rectangle to put back overlaps another"));
        }
    }
    Ok(())
}

pub(crate) fn put_regions<T>(regions: &mut Regions<T>, restore: Option<RegionsRestore<T>>) {
    let Some(restore) = restore else {
        return;
    };
    let removed: BTreeSet<Range> = restore.removed.into_iter().collect();
    regions.mutate_sorted(|items| {
        items.retain(|r| !removed.contains(&r.range));
        items.extend(restore.added);
        usual_base::sort::sort_by_key(items, |r| r.range);
    });
}

pub(crate) fn put_format_regions(
    regions: &mut Regions<crate::style_table::StyleId>,
    styles: &mut crate::style_table::StyleTable,
    restore: Option<RegionsRestore<CellFormat>>,
) {
    let Some(restore) = restore else {
        return;
    };
    let removed: BTreeSet<Range> = restore.removed.into_iter().collect();
    regions.mutate_sorted(|items| {
        items.retain(|r| !removed.contains(&r.range));
        items.extend(restore.added.into_iter().map(|r| Region {
            range: r.range,
            value: styles.intern(r.value),
        }));
        usual_base::sort::sort_by_key(items, |r| r.range);
    });
}

fn put_texts(map: &mut BTreeMap<CellRef, String>, texts: Option<Vec<CellText>>) {
    for cell in texts.into_iter().flatten() {
        let at = CellRef {
            row: cell.row,
            col: cell.col,
        };
        match cell.text {
            Some(text) => map.insert(at, text),
            None => map.remove(&at),
        };
    }
}

fn check_list<T: Identified>(current: &[T], restore: Option<&ListRestore<T>>) -> Result<(), Error> {
    let Some(restore) = restore else {
        return Ok(());
    };
    let mut seen = BTreeSet::new();
    for id in &restore.order {
        if !seen.insert(id.as_str()) {
            return Err(invalid("an object to put back is listed twice"));
        }
        if !restore.items.iter().any(|item| item.id() == id)
            && !current.iter().any(|item| item.id() == id)
        {
            return Err(invalid("an object to put back is neither given nor there"));
        }
    }
    let mut given = BTreeSet::new();
    for item in &restore.items {
        if !seen.contains(item.id()) || !given.insert(item.id()) {
            return Err(invalid(
                "an object to put back is not in its order, or is given twice",
            ));
        }
    }
    Ok(())
}

pub(crate) fn put_list<T: Identified + Clone>(
    current: &mut Vec<T>,
    restore: Option<ListRestore<T>>,
) {
    let Some(restore) = restore else {
        return;
    };
    let mut items: BTreeMap<String, T> = restore
        .items
        .into_iter()
        .map(|item| (item.id().to_owned(), item))
        .collect();
    let mut existing: BTreeMap<String, T> = std::mem::take(current)
        .into_iter()
        .map(|item| (item.id().to_owned(), item))
        .collect();
    *current = restore
        .order
        .iter()
        .filter_map(|id| items.remove(id).or_else(|| existing.remove(id)))
        .collect();
}

impl Workbook {
    /// Makes a file the workbook, keeping the time its formulas see.
    #[cfg(feature = "json-snapshots")]
    pub(crate) fn replace_with(&mut self, file: &str) -> Result<(), Error> {
        let mut next = crate::file::from_json(file)?;
        // The bytes this copy was given stay with it, whatever the file names.
        next.assets.extend(&self.assets);
        // The change applying the file is the latest, whatever the file says, and its random
        // numbers start from it.
        next.formulas.set_random_start(self.formulas.random_start());
        if let Some(clock) = self.formulas.clock() {
            next.set_clock(clock);
        } else {
            next.formulas.recalculate_volatile(&next.sheets);
        }
        if self.formulas.is_tracking_recalc() {
            // Every formula was worked out again, before the new workbook was followed.
            next.formulas.track_recalc(true);
            next.formulas.note_all_recalculated();
        }
        *self = next;
        Ok(())
    }

    #[cfg(not(feature = "json-snapshots"))]
    #[allow(clippy::unused_self)]
    pub(crate) fn replace_with(&mut self, _file: &str) -> Result<(), Error> {
        Err(Error::InvalidFile(
            "JSON workbook snapshots are disabled in this build".into(),
        ))
    }

    fn note_restored_formats(
        &mut self,
        index: usize,
        formats: Option<&RegionsRestore<CellFormat>>,
    ) {
        if let Some(formats) = formats {
            for &range in &formats.removed {
                self.formulas.note_format_change(index, range);
            }
            for region in &formats.added {
                self.formulas.note_format_change(index, region.range);
            }
        }
    }

    /// Applies a [`Restore`]: checks all of it, then puts it back.
    #[allow(clippy::too_many_lines)]
    pub(crate) fn restore(&mut self, restore: Restore) -> Result<(), Error> {
        self.check_restore(&restore)?;
        if let Some(locked) = restore.structure_protected {
            self.structure_password = restore.structure_password;
            self.structure_protected = locked;
        }
        // A sheet's unlocks go with its protection, and with the sheet.
        for part in &restore.sheets {
            if part.parts.protection.is_some() {
                self.access.forget(&part.sheet);
            }
        }
        for id in &restore.drop {
            self.access.forget(id);
        }
        let structural = !restore.drop.is_empty()
            || !restore.put.is_empty()
            || restore.order.is_some()
            || restore.names.is_some()
            || restore.calculation_mode.is_some();
        let mut values = structural;
        for id in &restore.drop {
            let index = self.sheet_index(id)?;
            let removed = self.sheets.remove(index);
            self.record_deleted_sheet_chunks(&removed);
        }
        let mut puts = restore.put;
        usual_base::sort::sort_by_key(&mut puts, |put| put.at);
        for put in puts {
            let mut sheet = Sheet::new(put.id, String::new());
            put.parts.put_into(&mut sheet, &mut self.styles);
            let at = (put.at as usize).min(self.sheets.len());
            self.sheets.insert(at, sheet);
        }
        let mut edited = Vec::new();
        for part in restore.sheets {
            let index = self.sheet_index(&part.sheet)?;
            values |= part.parts.changes_values();
            self.note_restored_formats(index, part.parts.formats.as_ref());
            let cells = part
                .parts
                .put_into(&mut self.sheets[index], &mut self.styles);
            // A table's header cell names its column, which formulas may refer to.
            values |= cells.iter().any(|&at| {
                self.sheets[index]
                    .objects
                    .tables
                    .iter()
                    .any(|t| t.has_header && t.range.start_row == at.row && t.range.has(at))
            });
            edited.extend(cells.into_iter().map(|at| Place { sheet: index, at }));
        }
        if let Some(names) = restore.names {
            self.formulas.names = names
                .into_iter()
                .map(|name| (crate::formula::name_key(&name), name))
                .collect();
        }
        if let Some(mode) = restore.calculation_mode {
            self.formulas.mode = mode;
        }
        let mut linked = Vec::new();
        if !restore.links.is_empty() || !restore.unlinks.is_empty() {
            let links = std::rc::Rc::make_mut(&mut self.formulas.links);
            for place in restore.unlinks {
                let key = (place.part, place.anchor);
                links.remove(&key);
                linked.push(key);
            }
            for link in restore.links {
                let key = crate::data_links::link_key(&link)
                    .ok_or_else(|| invalid("a link without an anchor"))?;
                links.insert(key.clone(), link);
                linked.push(key);
            }
        }
        if let Some(font) = restore.xlsx_default_font {
            self.xlsx_default_font = font;
        }
        if let Some(order) = restore.order {
            let mut sheets: BTreeMap<String, Sheet> = std::mem::take(&mut self.sheets)
                .into_iter()
                .map(|sheet| (sheet.id.clone(), sheet))
                .collect();
            self.sheets = order.iter().filter_map(|id| sheets.remove(id)).collect();
        }
        if structural {
            // Sheets moved: every formula's place may have.
            self.formulas.rebuild(&self.sheets);
        } else if values {
            self.formulas.reindex(&self.sheets);
        } else if !edited.is_empty() {
            if edited.len() == 1 {
                self.formulas.edit(&self.sheets, edited[0]);
            } else {
                let areas: Vec<crate::formula::Area> = edited
                    .iter()
                    .map(|&p| crate::formula::Area {
                        sheet: p.sheet,
                        first: p.at,
                        last: p.at,
                    })
                    .collect();
                self.formulas.batch_edit(&self.sheets, &edited, &areas);
            }
        }
        if !linked.is_empty() && !structural {
            self.formulas.links_changed(&self.sheets, &linked);
        }
        self.refresh_subtotal_visibility(true);
        Ok(())
    }

    fn check_restore(&self, restore: &Restore) -> Result<(), Error> {
        if let Some(Some(font)) = &restore.xlsx_default_font {
            crate::format::validate_default_font(font)?;
        }
        if let Some(hash) = &restore.structure_password {
            if restore.structure_protected != Some(true) {
                return Err(Error::InvalidData("Structure password requires protection"));
            }
            hash.check()?;
        }
        let mut ids: Vec<&str> = self.sheets.iter().map(|s| s.id.as_str()).collect();
        let mut dropped = BTreeSet::new();
        for id in &restore.drop {
            self.sheet_index(id)?;
            if !dropped.insert(id.as_str()) {
                return Err(invalid("a sheet to take out is listed twice"));
            }
        }
        ids.retain(|id| !dropped.contains(id));
        let empty = Sheet::new(String::new(), String::new());
        for put in &restore.put {
            crate::workbook::check_sheet_id(&put.id)?;
            if ids.contains(&put.id.as_str()) {
                return Err(Error::DuplicateSheetId(put.id.clone()));
            }
            if put.parts.name.is_none() {
                return Err(invalid("a sheet put back needs its name"));
            }
            put.parts.check(&empty)?;
            ids.push(&put.id);
        }
        let mut restored = BTreeSet::new();
        for part in &restore.sheets {
            let index = self.sheet_index(&part.sheet)?;
            if dropped.contains(part.sheet.as_str()) || !restored.insert(part.sheet.as_str()) {
                return Err(invalid(
                    "a sheet's parts are put back once, into a sheet that stays",
                ));
            }
            part.parts.check(&self.sheets[index])?;
        }
        // The workbook as it will be: its sheets' names unique, one of them shown.
        let final_sheet = |id: &str| {
            let put = restore.put.iter().find(|put| put.id == id);
            let part = restore
                .sheets
                .iter()
                .find(|part| part.sheet == id)
                .map(|part| &part.parts);
            let current = self.sheets.iter().find(|s| s.id == id);
            let name = put
                .and_then(|p| p.parts.name.clone())
                .or_else(|| part.and_then(|p| p.name.clone()))
                .or_else(|| current.map(|s| s.name.clone()))
                .unwrap_or_default();
            let hidden = put
                .and_then(|p| p.parts.hidden)
                .or_else(|| part.and_then(|p| p.hidden))
                .or_else(|| current.map(|s| s.hidden))
                .unwrap_or(false);
            (name, hidden)
        };
        let mut names = BTreeSet::new();
        let mut shown = false;
        for id in &ids {
            let (name, hidden) = final_sheet(id);
            if !names.insert(name.to_lowercase()) {
                return Err(Error::DuplicateSheetName(name));
            }
            shown |= !hidden;
        }
        if !shown {
            return Err(Error::LastVisibleSheet);
        }
        if let Some(order) = &restore.order {
            let given: BTreeSet<&str> = order.iter().map(String::as_str).collect();
            let have: BTreeSet<&str> = ids.iter().copied().collect();
            if given != have || order.len() != ids.len() {
                return Err(invalid(
                    "the order of sheets to put back is not of the sheets there",
                ));
            }
        }
        for link in &restore.links {
            crate::data_links::check_link(link)?;
        }
        if let Some(defined) = &restore.names {
            let mut keys = BTreeSet::new();
            let mut seen = BTreeSet::new();
            for name in defined {
                if !seen.insert(name.id.as_str()) || !keys.insert(crate::formula::name_key(name)) {
                    return Err(invalid("a defined name to put back is listed twice"));
                }
            }
        }
        Ok(())
    }
}
