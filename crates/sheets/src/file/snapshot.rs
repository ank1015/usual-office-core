use std::collections::BTreeMap;

use serde::{Deserialize, Serialize, Serializer};

use super::grid::{self, Grid};
use super::{FORMAT, ParsedCells, VERSION, empty_workbook, invalid};
use crate::insert::InsertObjects;
use crate::objects::Table;
use crate::range::Region;
use crate::sheet::Sheet;
use crate::{
    Border, CalculationMode, CellFormat, CellLink, CellNote, CellRef, Chart, CommentThread,
    ConditionalRule, DataValidation, DefinedName, Error, Filter, HeaderFooter, Op, OutlineGroup,
    PageLayout, PrintTitles, Range, SheetLayout, Sheets,
};

#[derive(Serialize)]
struct CellRefSer<'a> {
    row: u32,
    col: u32,
    input: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    cached: Option<std::borrow::Cow<'a, crate::Value>>,
}

#[derive(Serialize)]
struct LinkRefSer<'a> {
    row: u32,
    col: u32,
    url: &'a str,
}

#[derive(Serialize)]
struct NoteRefSer<'a> {
    row: u32,
    col: u32,
    text: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    author: Option<&'a str>,
}

/// A sheet's cells. In manual calculation a formula's answer waits for Calculate, so the file
/// keeps what each formula shows: a copy opened from it shows the same (CHANGE-SAME-005).
struct CellsRef<'a>(&'a Sheet, Option<(&'a crate::formula::Formulas, usize)>);

impl Serialize for CellsRef<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeSeq;
        let has_cached = !self.0.cached.is_empty();
        let mut seq = serializer.serialize_seq(Some(self.0.cells.len()))?;
        let mut buf = [0u8; 32];
        for (at, val) in self.0.cells.iter() {
            let input = self.0.cells.format_val(val, &mut buf);
            let cached = match self.1 {
                Some((formulas, sheet)) if val.is_formula() => Some(std::borrow::Cow::Owned(
                    formulas.formula_value(crate::formula::Place { sheet, at }),
                )),
                None if has_cached => self.0.cached.get(&at).map(std::borrow::Cow::Borrowed),
                Some(_) | None => None,
            };
            seq.serialize_element(&CellRefSer {
                row: at.row,
                col: at.col,
                input,
                cached,
            })?;
        }
        seq.end()
    }
}

struct FormatsRef<'a>(
    &'a [Region<crate::style_table::StyleId>],
    &'a crate::style_table::StyleTable,
);

impl Serialize for FormatsRef<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct FormatRegionSer<'a> {
            range: Range,
            value: &'a CellFormat,
        }
        serializer.collect_seq(self.0.iter().map(|r| FormatRegionSer {
            range: r.range,
            value: self.1.get(r.value),
        }))
    }
}

struct LinksRef<'a>(&'a BTreeMap<CellRef, String>);

impl Serialize for LinksRef<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.0.iter().map(|(at, url)| LinkRefSer {
            row: at.row,
            col: at.col,
            url,
        }))
    }
}

struct NotesRef<'a>(&'a BTreeMap<CellRef, crate::home::NoteContent>);

impl NotesRef<'_> {
    fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl Serialize for NotesRef<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.0.iter().map(|(at, note)| NoteRefSer {
            row: at.row,
            col: at.col,
            text: &note.text,
            author: note.author.as_deref(),
        }))
    }
}

/// Zero-clone borrowing serializer view of a workbook file.
#[derive(Serialize)]
pub(super) struct FileRef<'a> {
    format: &'static str,
    version: u32,
    #[serde(
        rename = "structureProtected",
        skip_serializing_if = "std::ops::Not::not"
    )]
    structure_protected: bool,
    #[serde(rename = "structurePassword", skip_serializing_if = "Option::is_none")]
    structure_password: Option<&'a crate::PasswordHash>,
    sheets: Vec<SheetRef<'a>>,
    #[serde(rename = "definedNames", skip_serializing_if = "Vec::is_empty")]
    defined_names: Vec<DefinedName>,
    #[serde(rename = "dataLinks", skip_serializing_if = "Vec::is_empty")]
    data_links: Vec<&'a crate::DataLink>,
    #[serde(rename = "calculationMode", skip_serializing_if = "Option::is_none")]
    calculation_mode: Option<CalculationMode>,
    #[serde(rename = "xlsxDefaultFont", skip_serializing_if = "Option::is_none")]
    xlsx_default_font: Option<&'a CellFormat>,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme: Option<&'a [String]>,
    /// The ID of the latest change applied, which random numbers start from (CHANGE-SAME-002).
    #[serde(rename = "lastChange", skip_serializing_if = "Option::is_none")]
    last_change: Option<&'a str>,
    /// The bytes of the assets its pictures name, as base64, when written with them.
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub(super) assets: std::collections::BTreeMap<String, String>,
}

#[derive(Serialize)]
struct SheetRef<'a> {
    #[serde(skip_serializing_if = "crate::Protection::is_default")]
    protection: &'a crate::Protection,
    id: &'a str,
    name: &'a str,
    color: &'a Option<String>,
    hidden: bool,
    layout: SheetLayout,
    cells: CellsRef<'a>,
    formats: FormatsRef<'a>,
    horizontal: &'a [Region<Border>],
    vertical: &'a [Region<Border>],
    merges: &'a [Range],
    links: LinksRef<'a>,
    comments: &'a [CommentThread],
    #[serde(skip_serializing_if = "NotesRef::is_empty")]
    notes: NotesRef<'a>,
    #[serde(
        rename = "conditionalRules",
        skip_serializing_if = "<[ConditionalRule]>::is_empty"
    )]
    conditional_rules: &'a [ConditionalRule],
    filter: &'a Option<Filter>,
    tables: &'a [Table],
    charts: &'a [Chart],
    #[serde(skip_serializing_if = "InsertObjects::is_empty")]
    insert: &'a InsertObjects,
    #[serde(rename = "pageLayout", skip_serializing_if = "Option::is_none")]
    page_layout: Option<&'a PageLayout>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<SheetDataRef<'a>>,
}

#[derive(Serialize)]
struct SheetDataRef<'a> {
    outlines: &'a [OutlineGroup],
    validation: &'a [Region<DataValidation>],
}

impl<'a> From<&'a Sheets> for FileRef<'a> {
    fn from(workbook: &'a Sheets) -> Self {
        Self {
            format: FORMAT,
            version: VERSION,
            structure_protected: workbook.structure_protected,
            structure_password: workbook.structure_password.as_ref(),
            sheets: workbook
                .sheets
                .iter()
                .enumerate()
                .map(|(i, sheet)| {
                    let mut saved = SheetRef::from_sheet(sheet, &workbook.styles);
                    if workbook.calculation_mode() == CalculationMode::Manual {
                        saved.cells = CellsRef(sheet, Some((&workbook.formulas, i)));
                    }
                    saved
                })
                .collect(),
            defined_names: workbook.defined_names(),
            data_links: workbook.formulas.links.values().collect(),
            calculation_mode: (workbook.calculation_mode() != CalculationMode::Automatic)
                .then(|| workbook.calculation_mode()),
            xlsx_default_font: workbook.xlsx_default_font.as_ref(),
            theme: workbook.theme.as_deref(),
            last_change: workbook.last_change(),
            assets: std::collections::BTreeMap::new(),
        }
    }
}

impl<'a> SheetRef<'a> {
    fn from_sheet(sheet: &'a Sheet, styles: &'a crate::style_table::StyleTable) -> Self {
        let objects = &sheet.objects;
        Self {
            protection: &sheet.protection,
            id: &sheet.id,
            name: &sheet.name,
            color: &sheet.color,
            hidden: sheet.hidden,
            layout: sheet.manual_layout(),
            cells: CellsRef(sheet, None),
            formats: FormatsRef(sheet.formats.as_slice(), styles),
            horizontal: sheet.horizontal.as_slice(),
            vertical: sheet.vertical.as_slice(),
            merges: &sheet.merges,
            links: LinksRef(&objects.links),
            comments: &objects.comments,
            notes: NotesRef(&objects.notes),
            conditional_rules: &objects.conditional_rules,
            filter: &objects.filter,
            tables: &objects.tables,
            charts: &objects.charts,
            insert: &objects.insert,
            page_layout: (sheet.page_layout != PageLayout::default()).then_some(&sheet.page_layout),
            data: (!sheet.outlines.is_empty() || !sheet.validation.is_empty()).then_some(
                SheetDataRef {
                    outlines: &sheet.outlines,
                    validation: sheet.validation.as_slice(),
                },
            ),
        }
    }
}

/// A workbook's native file, `usual-office/workbook` version 1, as `file::to_json` writes it and
/// `file::from_json` reads it: the grid sheets of a workbook and what is on them.
#[derive(Deserialize)]
#[cfg_attr(
    feature = "schema",
    derive(schemars::JsonSchema),
    schemars(rename = "SheetsFile")
)]
#[serde(deny_unknown_fields)]
pub(crate) struct File {
    #[cfg_attr(feature = "schema", schemars(extend("const" = "usual-office/workbook")))]
    pub(super) format: String,
    #[cfg_attr(feature = "schema", schemars(extend("const" = 1)))]
    pub(super) version: u32,
    #[serde(default, rename = "structureProtected")]
    structure_protected: bool,
    #[serde(default, rename = "structurePassword")]
    structure_password: Option<crate::PasswordHash>,
    sheets: Vec<SheetFile>,
    #[serde(default, rename = "definedNames")]
    defined_names: Vec<DefinedName>,
    #[serde(default, rename = "dataLinks")]
    data_links: Vec<crate::DataLink>,
    #[serde(default, rename = "calculationMode")]
    calculation_mode: Option<CalculationMode>,
    #[serde(default, rename = "xlsxDefaultFont")]
    xlsx_default_font: Option<CellFormat>,
    #[serde(default)]
    theme: Option<Vec<String>>,
    /// Absent from files no change was applied to, and from those written before changes had
    /// IDs.
    #[serde(default, rename = "lastChange")]
    last_change: Option<String>,
    /// The bytes of the assets its pictures name, as base64 by asset ID (the SHA-256 of the
    /// bytes), when written with them (`to_json_with_assets`).
    #[serde(default)]
    assets: std::collections::BTreeMap<String, String>,
}

/// A grid sheet.
#[derive(Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
struct SheetFile {
    #[serde(default)]
    protection: crate::Protection,
    id: String,
    name: String,
    color: Option<String>,
    hidden: bool,
    layout: SheetLayout,
    /// In row and then column order.
    #[cfg_attr(feature = "schema", schemars(with = "Vec<super::Cell>"))]
    cells: ParsedCells,
    formats: Vec<Region<CellFormat>>,
    horizontal: Vec<Region<Border>>,
    vertical: Vec<Region<Border>>,
    merges: Vec<Range>,
    /// In row and then column order.
    links: Vec<CellLink>,
    /// In the order they were added.
    comments: Vec<CommentThread>,
    #[serde(default)]
    notes: Vec<CellNote>,
    #[serde(default, rename = "conditionalRules")]
    conditional_rules: Vec<ConditionalRule>,
    filter: Option<Filter>,
    /// In the order they were added.
    tables: Vec<Table>,
    /// Bottom to top.
    charts: Vec<Chart>,
    #[serde(default)]
    insert: InsertObjects,
    #[serde(default, rename = "pageLayout")]
    page_layout: Option<PageLayout>,
    #[serde(default)]
    data: Option<SheetData>,
}

#[derive(Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
struct SheetData {
    outlines: Vec<OutlineGroup>,
    validation: Vec<Region<DataValidation>>,
}

/// The sheet objects loaded after all grids exist.
struct SheetObjects {
    links: Vec<CellLink>,
    comments: Vec<CommentThread>,
    notes: Vec<CellNote>,
    conditional_rules: Vec<ConditionalRule>,
    filter: Option<Filter>,
    tables: Vec<Table>,
    charts: Vec<Chart>,
    insert: InsertObjects,
}

impl SheetFile {
    fn split(self) -> (Grid, SheetObjects) {
        (
            Grid {
                id: self.id,
                name: self.name,
                color: self.color,
                hidden: self.hidden,
                layout: self.layout,
                cells: self.cells,
                formats: self.formats,
                horizontal: self.horizontal,
                vertical: self.vertical,
                merges: self.merges,
            },
            SheetObjects {
                links: self.links,
                comments: self.comments,
                notes: self.notes,
                conditional_rules: self.conditional_rules,
                filter: self.filter,
                tables: self.tables,
                charts: self.charts,
                insert: self.insert,
            },
        )
    }
}

fn theme(mut colors: Vec<String>) -> Result<Vec<String>, Error> {
    if colors.len() != 12 {
        return Err(invalid("a theme has twelve colours"));
    }
    for color in &mut colors {
        crate::format::normalize_color(color).map_err(invalid)?;
    }
    Ok(colors)
}

#[allow(clippy::too_many_lines)]
pub(super) fn read(file: File) -> Result<Sheets, Error> {
    let mut workbook = empty_workbook(file.sheets.is_empty())?;
    // The bytes it was written with, each the asset its ID names.
    for (id, text) in &file.assets {
        let bytes = usual_base::asset::from_base64(text)
            .filter(|bytes| usual_base::asset::id(bytes) == *id)
            .ok_or_else(|| invalid(format!("asset {id} is not its bytes")))?;
        workbook.assets.add(&bytes);
    }
    if let Some(font) = file.xlsx_default_font {
        crate::format::validate_default_font(&font).map_err(invalid)?;
        workbook.xlsx_default_font = Some(font);
    }
    workbook.theme = file.theme.map(theme).transpose()?;
    workbook.formulas.set_defer_recalc(true);
    let mut hidden = Vec::new();
    let mut objects = Vec::new();
    let mut data = Vec::new();
    let mut policies = Vec::new();
    for mut sheet in file.sheets {
        sheet.protection.check().map_err(invalid)?;
        policies.push(std::mem::take(&mut sheet.protection));
        let page_layout = sheet.page_layout.take();
        let data_state = sheet.data.take();
        let (sheet, extra) = sheet.split();
        let id = sheet.id.clone();
        grid::read_sheet(&mut workbook, sheet, &mut hidden)?;
        if let Some(layout) = page_layout {
            read_page_layout(&mut workbook, &id, layout)?;
        }
        if let Some(state) = data_state {
            data.push((id.clone(), state));
        }
        objects.push((id, extra));
    }
    // With every sheet in, as a chart may draw from any.
    let mut insert = Vec::new();
    for (id, mut extra) in objects {
        insert.push((id.clone(), std::mem::take(&mut extra.insert)));
        read_objects(&mut workbook, &id, extra)?;
    }
    for (_, state) in &insert {
        for drawing in &state.drawings {
            if let crate::DrawingContent::Picture { asset, .. } = &drawing.content
                && usual_base::asset::is_id(asset)
            {
                workbook.assets.name(asset);
            }
        }
    }
    read_insert(&mut workbook, insert)?;
    for (sheet, state) in data {
        for group in state.outlines {
            workbook
                .apply_checked(Op::AddOutlineGroup {
                    sheet: sheet.clone(),
                    group,
                })
                .map_err(invalid)?;
        }
        let written: Vec<Range> = state.validation.iter().map(|r| r.range).collect();
        for Region { range, value } in state.validation {
            workbook
                .apply_checked(Op::SetDataValidation {
                    sheet: sheet.clone(),
                    range,
                    rule: Some(Box::new(value)),
                })
                .map_err(invalid)?;
        }
        // As the file has them, as the formats are (`grid::read_sheet`).
        let rules = &mut workbook.sheet_mut(&sheet).map_err(invalid)?.validation;
        if let Some(kept) = rules.as_written(&written) {
            *rules = kept;
        }
    }
    let mut names = std::collections::BTreeSet::new();
    for definition in file.defined_names {
        if !names.insert(definition.id.clone()) {
            return Err(invalid("duplicate defined name ID"));
        }
        workbook
            .apply_checked(Op::SetDefinedName {
                definition: Box::new(definition),
            })
            .map_err(invalid)?;
    }
    let mut links = std::collections::BTreeSet::new();
    for link in file.data_links {
        if !links.insert(crate::data_links::link_key(&link)) {
            return Err(invalid("duplicate data link"));
        }
        workbook
            .apply_checked(Op::SetDataLink {
                link: Box::new(link),
            })
            .map_err(invalid)?;
    }
    if let Some(id) = &file.last_change
        && (id.is_empty() || id.chars().count() > 64)
    {
        return Err(invalid("a change's ID is 1 to 64 characters long"));
    }
    // Random numbers are worked out from the latest change, as on the copy that saved it.
    workbook.formulas.set_last_change(file.last_change);
    workbook.formulas.set_defer_recalc(false);
    workbook.formulas.rebuild(&workbook.sheets);
    workbook.refresh_subtotal_visibility(false);
    if let Some(mode) = file.calculation_mode {
        workbook
            .apply_checked(Op::SetCalculationMode { mode })
            .map_err(invalid)?;
    }
    if workbook.calculation_mode() == CalculationMode::Manual {
        for (i, sheet) in workbook.sheets.iter_mut().enumerate() {
            // The formulas now show them, and the file is saved from what they show. Only an
            // answer the engine cannot work out (an unknown function) is kept for Calculate.
            for (at, value) in std::mem::take(&mut sheet.cached) {
                let place = crate::formula::Place { sheet: i, at };
                let fresh = workbook.formulas.formula_value(place);
                if workbook.formulas.needs_imported_result(place, &fresh) {
                    sheet.cached.insert(at, value.clone());
                }
                workbook.formulas.seed_cache(place, &value);
            }
        }
    }
    for sheet in hidden {
        workbook
            .apply_checked(Op::HideSheet { sheet })
            .map_err(invalid)?;
    }
    for (sheet, policy) in workbook.sheets.iter_mut().zip(policies) {
        sheet.protection = policy;
    }
    if let Some(hash) = file.structure_password {
        if !file.structure_protected {
            return Err(invalid("Structure password requires protection"));
        }
        hash.check().map_err(invalid)?;
        workbook.structure_password = Some(hash);
    }
    workbook.structure_protected = file.structure_protected;
    Ok(workbook)
}

fn read_page_layout(workbook: &mut Sheets, id: &str, layout: PageLayout) -> Result<(), Error> {
    let mut apply = |op| workbook.apply_checked(op).map_err(invalid);
    apply(Op::SetPageSetup {
        sheet: id.to_owned(),
        setup: layout.setup,
    })?;
    apply(Op::SetSheetRightToLeft {
        sheet: id.to_owned(),
        enabled: layout.right_to_left,
    })?;
    apply(Op::SetPrintAreas {
        sheet: id.to_owned(),
        areas: layout.print_areas,
    })?;
    if layout.print_titles != PrintTitles::default() {
        apply(Op::SetPrintTitles {
            sheet: id.to_owned(),
            rows: layout.print_titles.rows,
            columns: layout.print_titles.columns,
        })?;
    }
    if layout.header_footer != HeaderFooter::default() {
        apply(Op::SetHeaderFooter {
            sheet: id.to_owned(),
            header_footer: Box::new(layout.header_footer),
        })?;
    }
    for row in layout.row_breaks {
        apply(Op::SetPageBreak {
            sheet: id.to_owned(),
            row: Some(row),
            column: None,
            enabled: true,
        })?;
    }
    for column in layout.column_breaks {
        apply(Op::SetPageBreak {
            sheet: id.to_owned(),
            row: None,
            column: Some(column),
            enabled: true,
        })?;
    }
    Ok(())
}

fn read_insert(workbook: &mut Sheets, objects: Vec<(String, InsertObjects)>) -> Result<(), Error> {
    let mut selectors = Vec::new();
    let mut drawings = std::collections::BTreeSet::new();
    let mut pivots = std::collections::BTreeSet::new();
    let mut slicers = std::collections::BTreeSet::new();
    for (sheet, insert) in objects {
        for drawing in insert.drawings {
            if !drawings.insert(drawing.id.clone()) {
                return Err(invalid("duplicate drawing ID"));
            }
            let (id, z) = (drawing.id.clone(), drawing.z);
            workbook
                .apply_checked(Op::SetDrawing {
                    sheet: sheet.clone(),
                    drawing: Box::new(drawing),
                })
                .map_err(invalid)?;
            // Its place in the stack, as the file has it (adding put it on top).
            if let Some(found) = workbook
                .sheet_mut(&sheet)
                .map_err(invalid)?
                .objects
                .insert
                .drawings
                .iter_mut()
                .find(|d| d.id == id)
            {
                found.z = z;
            }
        }
        for pivot in insert.pivots {
            if !pivots.insert(pivot.id.clone()) {
                return Err(invalid("duplicate pivot table ID"));
            }
            workbook
                .apply_checked(Op::SetPivotTable {
                    sheet: sheet.clone(),
                    pivot: Box::new(pivot),
                })
                .map_err(invalid)?;
        }
        selectors.push((sheet, insert.slicers));
    }
    for (sheet, items) in selectors {
        for slicer in items {
            if !slicers.insert(slicer.id.clone()) {
                return Err(invalid("duplicate slicer ID"));
            }
            workbook
                .apply_checked(Op::SetSlicer {
                    sheet: sheet.clone(),
                    slicer: Box::new(slicer),
                })
                .map_err(invalid)?;
        }
    }
    Ok(())
}

fn read_objects(workbook: &mut Sheets, id: &str, objects: SheetObjects) -> Result<(), Error> {
    let sheet = || id.to_owned();
    let mut ops = Vec::new();
    for link in objects.links {
        ops.push(Op::SetLink {
            sheet: sheet(),
            row: link.row,
            col: link.col,
            url: Some(link.url),
            text: None,
        });
    }
    for thread in objects.comments {
        read_thread(&mut ops, id, thread)?;
    }
    let mut notes = std::collections::BTreeSet::new();
    let mut authors = Vec::new();
    for note in objects.notes {
        if !notes.insert((note.row, note.col)) {
            return Err(invalid("there is more than one note in a cell"));
        }
        if let Some(author) = note.author {
            authors.push((
                CellRef {
                    row: note.row,
                    col: note.col,
                },
                author,
            ));
        }
        ops.push(Op::SetNote {
            sheet: sheet(),
            row: note.row,
            col: note.col,
            text: Some(note.text),
        });
    }
    let mut rule_ids = std::collections::BTreeSet::new();
    // New rules go to the front; replay from lowest to highest priority.
    for rule in objects.conditional_rules.into_iter().rev() {
        if !rule_ids.insert(rule.id.clone()) {
            return Err(invalid(
                "there is more than one conditional rule with the same ID",
            ));
        }
        ops.push(Op::SetConditionalRule {
            sheet: sheet(),
            rule: Box::new(rule),
        });
    }
    if let Some(filter) = objects.filter {
        ops.push(Op::SetFilter {
            sheet: sheet(),
            range: Some(filter.range),
        });
        if filter.sort.is_some() {
            ops.push(Op::SetFilterSort {
                sheet: sheet(),
                sort: filter.sort,
            });
        }
        for column in filter.criteria {
            ops.push(Op::SetFilterCriteria {
                sheet: sheet(),
                column: column.column,
                criteria: Some(column.criteria),
            });
        }
    }
    let mut imported_headers = Vec::new();
    for table in objects.tables {
        for (column, data) in (0..).zip(&table.columns) {
            if let Some(header) = &data.imported_header {
                imported_headers.push((table.id.clone(), column, header.clone()));
            }
        }
        read_table(&mut ops, id, table)?;
    }
    let stacked: Vec<_> = objects.charts.iter().map(|c| (c.id.clone(), c.z)).collect();
    ops.extend(objects.charts.into_iter().map(|chart| Op::AddChart {
        sheet: sheet(),
        id: chart.id,
        spec: Box::new(chart.spec),
        anchor: chart.anchor,
        width: chart.width,
        height: chart.height,
    }));
    for op in ops {
        workbook.apply_checked(op).map_err(invalid)?;
    }
    restack_charts(workbook, id, stacked)?;
    for (at, author) in authors {
        workbook
            .restore_note_author(id, at, author)
            .map_err(invalid)?;
    }
    for (table, column, header) in imported_headers {
        workbook
            .restore_imported_table_header(&table, column, header)
            .map_err(invalid)?;
    }
    Ok(())
}

/// Each chart's place in the stack, as the file has it (adding put each on top).
fn restack_charts(
    workbook: &mut Sheets,
    id: &str,
    stacked: Vec<(String, u32)>,
) -> Result<(), Error> {
    let charts = &mut workbook.sheet_mut(id).map_err(invalid)?.objects.charts;
    for (chart, z) in stacked {
        if let Some(found) = charts.iter_mut().find(|c| c.id == chart) {
            found.z = z;
        }
    }
    Ok(())
}

fn read_thread(ops: &mut Vec<Op>, sheet: &str, thread: CommentThread) -> Result<(), Error> {
    let mut messages = thread.messages.into_iter();
    let first = messages
        .next()
        .ok_or_else(|| invalid("a comment thread has no message"))?;
    if first.id != thread.id {
        return Err(invalid("a comment thread's ID is not its first message's"));
    }
    let mut edits = Vec::new();
    let mut note_edit = |id: &str, text: &str, edited: Option<f64>| {
        if let Some(at) = edited {
            edits.push(Op::EditComment {
                id: id.to_owned(),
                text: text.to_owned(),
                at,
            });
        }
    };
    note_edit(&first.id, &first.text, first.edited_at);
    ops.push(Op::AddComment {
        sheet: sheet.to_owned(),
        row: thread.row,
        col: thread.col,
        id: first.id,
        author: first.author,
        text: first.text,
        at: first.at,
    });
    for reply in messages {
        note_edit(&reply.id, &reply.text, reply.edited_at);
        ops.push(Op::ReplyComment {
            thread: thread.id.clone(),
            id: reply.id,
            author: reply.author,
            text: reply.text,
            at: reply.at,
        });
    }
    ops.extend(edits);
    // Last: a reply reopens a thread.
    if thread.resolved {
        ops.push(Op::ResolveThread {
            thread: thread.id,
            resolved: true,
        });
    }
    Ok(())
}

fn read_table(ops: &mut Vec<Op>, sheet: &str, table: Table) -> Result<(), Error> {
    let width = table.range.end_col.checked_sub(table.range.start_col);
    if width.map(|w| w as usize + 1) != Some(table.columns.len()) {
        return Err(invalid(
            "a table has not one column for each of its range's",
        ));
    }
    ops.push(Op::AddTable {
        sheet: sheet.to_owned(),
        id: table.id.clone(),
        range: table.range,
        name: table.name,
        has_header: table.has_header,
    });
    for (column, data) in (0..).zip(table.columns) {
        // With a header, the header cell names the column: setting a name would type it there.
        if table.has_header && data.name.is_some() {
            return Err(invalid(
                "a column of a table with a header has a name of its own",
            ));
        }
        ops.push(Op::SetTableColumn {
            table: table.id.clone(),
            column,
            name: data.name,
            column_type: Some(data.column_type),
        });
    }
    ops.push(Op::SetTableStyle {
        table: table.id,
        style: table.style,
    });
    Ok(())
}
