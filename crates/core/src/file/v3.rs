//! Version 3 adds what a sheet holds besides its cells: links, comment threads, its filter,
//! tables and charts. A sheet is otherwise written as in version 2. Version 4 keeps this shape,
//! with more of a chart's look (see `v4.rs`).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize, Serializer};

use super::v2::{self, SheetV2};
use super::{
    CellV1 as Cell, FORMAT, LATEST, PAGE_COMMENTS, PAGES, SITES, VALUE_FILTERS, VERSION,
    empty_workbook, invalid,
};
use crate::insert::InsertObjects;
use crate::objects::Table;
use crate::range::Region;
use crate::sheet::Sheet;
use crate::{
    Border, CalculationMode, CellFormat, CellLink, CellNote, CellRef, Chart, CommentThread,
    ConditionalRule, DataValidation, DefinedName, Doc, Error, Filter, HeaderFooter, Op,
    OutlineGroup, Page, PageLayout, PrintTitles, Range, SheetKind, SheetLayout, Workbook,
};

#[derive(Serialize)]
struct CellRefSer<'a> {
    row: u32,
    col: u32,
    input: &'a str,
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
}

struct CellsRef<'a>(&'a BTreeMap<CellRef, String>);

impl Serialize for CellsRef<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.0.iter().map(|(at, input)| CellRefSer {
            row: at.row,
            col: at.col,
            input,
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

struct NotesRef<'a>(&'a BTreeMap<CellRef, String>);

impl NotesRef<'_> {
    fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl Serialize for NotesRef<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.0.iter().map(|(at, text)| NoteRefSer {
            row: at.row,
            col: at.col,
            text,
        }))
    }
}

/// Zero-clone borrowing serializer view of a workbook file.
#[derive(Serialize)]
pub(super) struct FileRef<'a> {
    format: &'static str,
    version: u32,
    sheets: Vec<SheetRef<'a>>,
    #[serde(rename = "definedNames", skip_serializing_if = "Vec::is_empty")]
    defined_names: Vec<DefinedName>,
    #[serde(rename = "calculationMode", skip_serializing_if = "Option::is_none")]
    calculation_mode: Option<CalculationMode>,
    #[serde(
        rename = "allowedDomains",
        skip_serializing_if = "<[String]>::is_empty"
    )]
    allowed_domains: &'a [String],
}

#[derive(Serialize)]
struct SheetRef<'a> {
    id: &'a str,
    name: &'a str,
    #[serde(skip_serializing_if = "is_sheet")]
    kind: SheetKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    page: &'a Option<Page>,
    #[serde(skip_serializing_if = "Option::is_none")]
    doc: &'a Option<Doc>,
    color: &'a Option<String>,
    hidden: bool,
    layout: SheetLayout,
    cells: CellsRef<'a>,
    formats: &'a [Region<CellFormat>],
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

impl<'a> From<&'a Workbook> for FileRef<'a> {
    fn from(workbook: &'a Workbook) -> Self {
        Self {
            format: FORMAT,
            // The version that holds it: a later one only for what only it holds.
            version: if workbook
                .sheets
                .iter()
                .any(|s| s.doc.as_ref().is_some_and(Doc::has_sheet_tables))
            {
                LATEST
            } else if workbook
                .sheets
                .iter()
                .any(|s| s.doc.as_ref().is_some_and(Doc::has_columns))
            {
                23
            } else if workbook.sheets.iter().any(|s| {
                s.doc
                    .as_ref()
                    .is_some_and(|doc| doc.has_suggestions() || !s.objects.comments.is_empty())
            }) {
                22
            } else if workbook.sheets.iter().any(|s| s.kind == SheetKind::Doc) {
                super::DOC_BLOCKS
            } else if workbook
                .sheets
                .iter()
                .any(|s| s.kind != SheetKind::Sheet && !s.objects.comments.is_empty())
            {
                PAGE_COMMENTS
            } else if !workbook.domains.is_empty() {
                SITES
            } else if workbook.sheets.iter().any(|s| s.kind != SheetKind::Sheet) {
                PAGES
            } else if workbook.sheets.iter().any(|s| s.objects.insert.is_v16()) {
                VALUE_FILTERS
            } else {
                VERSION
            },
            sheets: workbook.sheets.iter().map(SheetRef::from).collect(),
            defined_names: workbook.defined_names(),
            calculation_mode: (workbook.calculation_mode() != CalculationMode::Automatic)
                .then(|| workbook.calculation_mode()),
            allowed_domains: &workbook.domains,
        }
    }
}

impl<'a> From<&'a Sheet> for SheetRef<'a> {
    fn from(sheet: &'a Sheet) -> Self {
        let objects = &sheet.objects;
        Self {
            id: &sheet.id,
            name: &sheet.name,
            kind: sheet.kind,
            page: &sheet.page,
            doc: &sheet.doc,
            color: &sheet.color,
            hidden: sheet.hidden,
            layout: sheet.manual_layout(),
            cells: CellsRef(&sheet.cells),
            formats: &sheet.formats.0,
            horizontal: &sheet.horizontal.0,
            vertical: &sheet.vertical.0,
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
            data: (!sheet.outlines.is_empty() || !sheet.validation.0.is_empty()).then_some(
                SheetDataRef {
                    outlines: &sheet.outlines,
                    validation: &sheet.validation.0,
                },
            ),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileV3 {
    #[serde(rename = "format")]
    _format: String,
    version: u32,
    sheets: Vec<SheetV3>,
    #[serde(default, rename = "definedNames")]
    defined_names: Vec<DefinedName>,
    #[serde(default, rename = "calculationMode")]
    calculation_mode: Option<CalculationMode>,
    #[serde(default, rename = "allowedDomains")]
    allowed_domains: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SheetV3 {
    id: String,
    name: String,
    #[serde(default)]
    kind: SheetKind,
    #[serde(default)]
    page: Option<Page>,
    #[serde(default)]
    doc: Option<Doc>,
    color: Option<String>,
    hidden: bool,
    layout: SheetLayout,
    cells: Vec<Cell>,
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
    data: Option<SheetDataV9>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SheetDataV9 {
    outlines: Vec<OutlineGroup>,
    validation: Vec<Region<DataValidation>>,
}

/// What version 3 adds to a sheet.
struct ObjectsV3 {
    links: Vec<CellLink>,
    comments: Vec<CommentThread>,
    notes: Vec<CellNote>,
    conditional_rules: Vec<ConditionalRule>,
    filter: Option<Filter>,
    tables: Vec<Table>,
    charts: Vec<Chart>,
    insert: InsertObjects,
}

impl SheetV3 {
    fn has_home_state(&self) -> bool {
        !self.notes.is_empty()
            || !self.conditional_rules.is_empty()
            || self
                .formats
                .iter()
                .any(|format| format.value.has_home_attributes())
            || self.tables.iter().any(|table| table.style.preset.is_some())
            || self
                .filter
                .as_ref()
                .is_some_and(|filter| filter.sort.is_some())
    }

    /// What only version 10 writes.
    fn has_v10_state(&self) -> bool {
        self.conditional_rules.iter().any(ConditionalRule::is_v10)
            || self
                .data
                .as_ref()
                .is_some_and(|data| data.validation.iter().any(|region| region.value.is_v10()))
            || self
                .page_layout
                .as_ref()
                .is_some_and(|layout| layout.setup.is_v10())
    }

    /// What only version 12 writes.
    fn has_v12_state(&self) -> bool {
        self.page_layout.as_ref().is_some_and(PageLayout::is_v12)
    }

    fn has_insert_state(&self) -> bool {
        !self.insert.is_empty()
            || self
                .formats
                .iter()
                .any(|format| format.value.checkbox.is_some())
            || self
                .charts
                .iter()
                .any(|chart| chart.spec.has_insert_state())
    }

    fn split(self) -> (SheetV2, ObjectsV3) {
        (
            SheetV2 {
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
            ObjectsV3 {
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

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    read_sheets(json, Charts::V3)
}

/// What a file's charts may hold.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Charts {
    /// Only what version 3 had.
    V3,
    /// Also what version 4 adds.
    V4,
}

/// A file of version 3's shape: version 3, or version 4 with its charts' new fields.
// Each part of a file in turn, read as the operations that make it.
#[allow(clippy::too_many_lines)]
pub(super) fn read_sheets(json: &str, charts: Charts) -> Result<Workbook, Error> {
    let file: FileV3 = serde_json::from_str(json).map_err(invalid)?;
    refuse_what_later_versions_add(&file)?;
    let mut workbook = empty_workbook(file.sheets.is_empty())?;
    workbook.formulas.set_defer_recalc(true);
    let mut hidden = Vec::new();
    let mut objects = Vec::new();
    let mut data = Vec::new();
    let mut pages = Vec::new();
    for mut sheet in file.sheets {
        if sheet.kind != SheetKind::Sheet {
            pages.push(read_tab(&mut workbook, file.version, sheet, &mut hidden)?);
            continue;
        }
        if sheet.page.is_some() {
            return Err(invalid("a sheet has a page's content"));
        }
        if sheet.doc.is_some() {
            return Err(invalid("a sheet has a document's content"));
        }
        if file.version < 6 && sheet.has_home_state() {
            return Err(invalid(format!(
                "a version {} file cannot hold Home formatting",
                file.version
            )));
        }
        if file.version < 7 && sheet.has_insert_state() {
            return Err(invalid(format!(
                "a version {} file cannot hold Insert objects",
                file.version
            )));
        }
        let page_layout = sheet.page_layout.take();
        let data_state = sheet.data.take();
        let (sheet, extra) = sheet.split();
        let id = sheet.id.clone();
        v2::read_sheet(&mut workbook, sheet, &mut hidden)?;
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
        read_objects(&mut workbook, &id, extra, charts)?;
    }
    read_insert(&mut workbook, insert)?;
    // With every sheet in, as a page reads from any.
    for (sheet, content, comments) in pages {
        match content {
            Content::Page(page) => {
                workbook
                    .apply(Op::SetPage {
                        sheet: sheet.clone(),
                        html: page.html,
                    })
                    .map_err(invalid)?;
                if comments.iter().any(|t| t.element.is_none()) {
                    return Err(invalid("a comment on a page is on none of its elements"));
                }
            }
            Content::Doc(doc) => read_doc(&mut workbook, sheet.clone(), *doc)?,
        }
        workbook.load_threads(&sheet, comments)?;
    }
    for (sheet, state) in data {
        for group in state.outlines {
            workbook
                .apply(Op::AddOutlineGroup {
                    sheet: sheet.clone(),
                    group,
                })
                .map_err(invalid)?;
        }
        let written: Vec<Range> = state.validation.iter().map(|r| r.range).collect();
        for Region { range, value } in state.validation {
            workbook
                .apply(Op::SetDataValidation {
                    sheet: sheet.clone(),
                    range,
                    rule: Some(value),
                })
                .map_err(invalid)?;
        }
        // As the file has them, as the formats are (`v2::read_sheet`).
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
            .apply(Op::SetDefinedName { definition })
            .map_err(invalid)?;
    }
    workbook.formulas.set_defer_recalc(false);
    workbook.formulas.rebuild(&workbook.sheets);
    workbook_wide(
        &mut workbook,
        file.version,
        file.calculation_mode,
        &file.allowed_domains,
    )?;
    for sheet in hidden {
        workbook.apply(Op::HideSheet { sheet }).map_err(invalid)?;
    }
    Ok(workbook)
}

/// What a file keeps of the workbook as a whole: its calculation mode, and the sites its pages
/// may reach, which only version 18 and after can hold.
fn workbook_wide(
    workbook: &mut Workbook,
    version: u32,
    calculation_mode: Option<CalculationMode>,
    domains: &[String],
) -> Result<(), Error> {
    if let Some(mode) = calculation_mode {
        workbook
            .apply(Op::SetCalculationMode { mode })
            .map_err(invalid)?;
    }
    if !domains.is_empty() && version < 18 {
        return Err(invalid(format!(
            "a version {version} file cannot hold sites its pages may reach"
        )));
    }
    for domain in domains {
        workbook
            .apply(Op::AllowDomain {
                domain: domain.clone(),
            })
            .map_err(invalid)?;
    }
    Ok(())
}

// Serde's `skip_serializing_if` gives a reference.
#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_sheet(kind: &SheetKind) -> bool {
    *kind == SheetKind::Sheet
}

/// The content of a tab of another kind than a sheet.
enum Content {
    Page(Page),
    Doc(Box<Doc>),
}

/// A document's paragraphs, as the operations that make them; its page is the one every
/// document has (no operation changes it yet).
fn read_doc(workbook: &mut Workbook, sheet: String, doc: Doc) -> Result<(), Error> {
    // Any page a document can have, though this version gives every new one Letter: a later
    // one sets it, and its files open here.
    if !crate::doc::is_page(&doc.page) {
        return Err(invalid(
            "a document's page has a width and height above 0, and margins 0 or more that leave room between them",
        ));
    }
    workbook.load_doc(sheet, doc).map_err(invalid)?;
    Ok(())
}

/// A tab of another kind than a sheet: added, with its colour, and its content to be set once
/// every sheet it may read is in. What a sheet holds must be empty in it.
fn read_tab(
    workbook: &mut Workbook,
    version: u32,
    tab: SheetV3,
    hidden: &mut Vec<String>,
) -> Result<(String, Content, Vec<CommentThread>), Error> {
    if version < 17 {
        return Err(invalid(format!(
            "a version {version} file cannot hold a tab that is not a sheet"
        )));
    }
    if tab.kind == SheetKind::Doc && version < 20 {
        return Err(invalid(format!(
            "a version {version} file cannot hold a document"
        )));
    }
    let empty = tab.cells.is_empty()
        && tab.formats.is_empty()
        && tab.horizontal.is_empty()
        && tab.vertical.is_empty()
        && tab.merges.is_empty()
        && tab.links.is_empty()
        && tab.notes.is_empty()
        && tab.conditional_rules.is_empty()
        && tab.filter.is_none()
        && tab.tables.is_empty()
        && tab.charts.is_empty()
        && tab.insert.is_empty()
        && tab.page_layout.is_none()
        && tab.data.is_none()
        && tab.layout == Sheet::new(String::new(), String::new()).manual_layout();
    if !empty {
        return Err(invalid(format!(
            "{:?} is not a sheet, but holds cells",
            tab.name
        )));
    }
    if !tab.comments.is_empty() && version < 19 {
        return Err(invalid(format!(
            "a version {version} file cannot hold comments on a page"
        )));
    }
    let content = match tab.kind {
        SheetKind::Html if tab.doc.is_none() => Content::Page(
            tab.page
                .ok_or_else(|| invalid(format!("the page {:?} has no content", tab.name)))?,
        ),
        SheetKind::Doc if tab.page.is_none() => {
            if version < 24 && tab.doc.as_ref().is_some_and(Doc::has_sheet_tables) {
                return Err(invalid("sheet tables require file version 24"));
            }
            if version < 23 && tab.doc.as_ref().is_some_and(Doc::has_columns) {
                return Err(invalid("document columns require file version 23"));
            }
            if version < 22
                && (!tab.comments.is_empty() || tab.doc.as_ref().is_some_and(Doc::has_suggestions))
            {
                return Err(invalid("document review requires file version 22"));
            }
            Content::Doc(Box::new(tab.doc.ok_or_else(|| {
                invalid(format!("the document {:?} has no content", tab.name))
            })?))
        }
        _ => {
            return Err(invalid(format!(
                "{:?} holds what its kind of tab does not",
                tab.name
            )));
        }
    };
    workbook
        .apply(Op::AddTab {
            id: tab.id.clone(),
            name: tab.name,
            kind: tab.kind,
        })
        .map_err(invalid)?;
    workbook
        .apply(Op::SetSheetColor {
            sheet: tab.id.clone(),
            color: tab.color,
        })
        .map_err(invalid)?;
    if tab.hidden {
        hidden.push(tab.id.clone());
    }
    Ok((tab.id, content, tab.comments))
}

/// Refuses a file that holds what only a later version than its own writes.
fn refuse_what_later_versions_add(file: &FileV3) -> Result<(), Error> {
    if file.version < 8
        && (!file.defined_names.is_empty()
            || file.calculation_mode.is_some()
            || file.sheets.iter().any(|sheet| sheet.page_layout.is_some()))
    {
        return Err(invalid(
            "this workbook version cannot hold Page Layout or Formulas settings",
        ));
    }
    if file.version < 9 && file.sheets.iter().any(|sheet| sheet.data.is_some()) {
        return Err(invalid(
            "this workbook version cannot hold validation rules or outlines",
        ));
    }
    if file.version < 10
        && (file.defined_names.iter().any(|name| name.scope.is_some())
            || file.sheets.iter().any(SheetV3::has_v10_state))
    {
        return Err(invalid(format!(
            "a version {} file cannot hold what version 10 adds",
            file.version
        )));
    }
    if file.version < 12 && file.sheets.iter().any(SheetV3::has_v12_state) {
        return Err(invalid(format!(
            "a version {} file cannot hold print titles, headers, footers or a page order",
            file.version
        )));
    }
    if file.version < 13 && file.sheets.iter().any(|sheet| sheet.insert.is_v13()) {
        return Err(invalid(format!(
            "a version {} file cannot hold what version 13 adds",
            file.version
        )));
    }
    if file.version < 14 && file.sheets.iter().any(|sheet| v2::has_runs(&sheet.layout)) {
        return Err(invalid(format!(
            "a version {} file cannot hold runs of rows or columns",
            file.version
        )));
    }
    if file.version < 15 && file.sheets.iter().any(|sheet| sheet.insert.is_v15()) {
        return Err(invalid(format!(
            "a version {} file cannot hold components",
            file.version
        )));
    }
    if file.version < 16 && file.sheets.iter().any(|sheet| sheet.insert.is_v16()) {
        return Err(invalid(format!(
            "a version {} file cannot hold a PivotTable's value filters",
            file.version
        )));
    }
    Ok(())
}

fn read_page_layout(workbook: &mut Workbook, id: &str, layout: PageLayout) -> Result<(), Error> {
    let mut apply = |op| workbook.apply(op).map_err(invalid);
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
            header_footer: layout.header_footer,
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

fn read_insert(
    workbook: &mut Workbook,
    objects: Vec<(String, InsertObjects)>,
) -> Result<(), Error> {
    let mut selectors = Vec::new();
    let mut drawings = std::collections::BTreeSet::new();
    let mut pivots = std::collections::BTreeSet::new();
    let mut slicers = std::collections::BTreeSet::new();
    let mut components = std::collections::BTreeSet::new();
    for (sheet, insert) in objects {
        for drawing in insert.drawings {
            if !drawings.insert(drawing.id.clone()) {
                return Err(invalid("duplicate drawing ID"));
            }
            workbook
                .apply(Op::SetDrawing {
                    sheet: sheet.clone(),
                    drawing,
                })
                .map_err(invalid)?;
        }
        for pivot in insert.pivots {
            if !pivots.insert(pivot.id.clone()) {
                return Err(invalid("duplicate pivot table ID"));
            }
            workbook
                .apply(Op::SetPivotTable {
                    sheet: sheet.clone(),
                    pivot,
                })
                .map_err(invalid)?;
        }
        for component in insert.components {
            if !components.insert(component.id.clone()) {
                return Err(invalid("duplicate component ID"));
            }
            workbook
                .apply(Op::SetComponent {
                    sheet: sheet.clone(),
                    component,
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
                .apply(Op::SetSlicer {
                    sheet: sheet.clone(),
                    slicer,
                })
                .map_err(invalid)?;
        }
    }
    Ok(())
}

fn read_objects(
    workbook: &mut Workbook,
    id: &str,
    objects: ObjectsV3,
    charts: Charts,
) -> Result<(), Error> {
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
    for note in objects.notes {
        if !notes.insert((note.row, note.col)) {
            return Err(invalid("there is more than one note in a cell"));
        }
        ops.push(Op::SetNote {
            sheet: sheet(),
            row: note.row,
            col: note.col,
            text: Some(note.text),
        });
    }
    let mut rule_ids = std::collections::BTreeSet::new();
    for rule in objects.conditional_rules {
        if !rule_ids.insert(rule.id.clone()) {
            return Err(invalid(
                "there is more than one conditional rule with the same ID",
            ));
        }
        ops.push(Op::SetConditionalRule {
            sheet: sheet(),
            rule,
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
    for table in objects.tables {
        read_table(&mut ops, id, table)?;
    }
    for chart in objects.charts {
        if charts == Charts::V3 && !chart.spec.is_v3() {
            return Err(invalid(format!(
                "chart {:?} has what only version 4 holds",
                chart.id
            )));
        }
        ops.push(Op::AddChart {
            sheet: sheet(),
            id: chart.id,
            spec: chart.spec,
            anchor: chart.anchor,
            width: chart.width,
            height: chart.height,
        });
    }
    for op in ops {
        workbook.apply(op).map_err(invalid)?;
    }
    Ok(())
}

impl Workbook {
    pub(crate) fn load_threads(
        &mut self,
        sheet: &str,
        threads: Vec<CommentThread>,
    ) -> Result<(), Error> {
        let mut ops = Vec::new();
        for thread in threads {
            read_thread(&mut ops, sheet, thread)?;
        }
        for op in ops {
            self.apply(op).map_err(invalid)?;
        }
        Ok(())
    }
}

fn read_thread(ops: &mut Vec<Op>, sheet: &str, thread: CommentThread) -> Result<(), Error> {
    let anchor = match (&thread.from, &thread.to) {
        (Some(_), Some(_)) if thread.row == 0 && thread.col == 0 => {
            crate::CommentAnchor::Text(thread.doc_range().expect("both ends"))
        }
        (None, None) if !thread.deleted => crate::CommentAnchor::Cell {
            row: thread.row,
            col: thread.col,
        },
        _ => return Err(invalid("invalid document comment range")),
    };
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
        anchor,
        element: thread.element,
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
