//! Excel workbook interchange through the shared Office Open XML package reader.
mod append;
mod colors;
mod comments;
mod data_links;
mod drawings;
pub use append::append;
mod filters;
mod grid;
mod objects;
mod outline;
mod package;
mod print;
mod protection;
mod rules;
mod styles;
mod table_totals;
mod write;
pub use write::write;

use crate::{CalculationMode, DefinedName, Error, Op, Workbook};
use package::{Relationships, part, relationships};
use std::collections::{BTreeMap, BTreeSet};
use usual_ooxml::{
    xml::{Element, REL},
    zip::Archive,
};

const NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
type Omissions = BTreeSet<String>;

pub(crate) fn validate_default_font(format: &crate::CellFormat) -> Result<(), Error> {
    let font = crate::CellFormat {
        font_family: format.font_family.clone(),
        font_family_class: format.font_family_class,
        font_outline: format.font_outline,
        font_shadow: format.font_shadow,
        font_size: format.font_size,
        bold: format.bold,
        italic: format.italic,
        strikethrough: format.strikethrough,
        underline: format.underline,
        double_underline: format.double_underline,
        baseline: format.baseline,
        text_color: format.text_color.clone(),
        ..crate::CellFormat::default()
    };
    if &font != format {
        return Err(Error::InvalidFile(
            "the Excel default font contains non-font attributes".into(),
        ));
    }
    crate::FormatPatch::from(font).normalize()
}

trait SpreadsheetElement {
    fn a(&self, name: &str) -> Option<&str>;
    fn child_s(&self, name: &str) -> Option<&Element>;
    fn children_s<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Element>;
    fn flag(&self, name: &str) -> bool;
}
impl SpreadsheetElement for Element {
    fn a(&self, name: &str) -> Option<&str> {
        self.attr("", name)
    }
    fn child_s(&self, name: &str) -> Option<&Element> {
        self.child(NS, name)
    }
    fn children_s<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Element> {
        self.elements().filter(move |el| el.is(NS, name))
    }
    fn flag(&self, name: &str) -> bool {
        matches!(self.a(name), Some("1" | "true"))
    }
}

fn rich_text(item: &Element, omitted: &mut Omissions) -> String {
    let mut text = String::new();
    for el in item.elements() {
        if el.is(NS, "t") {
            text += &el.text();
        }
        if el.is(NS, "r") {
            if el.child_s("rPr").is_some() {
                omitted.insert("in-cell rich text formatting".into());
            }
            if let Some(t) = el.child_s("t") {
                text += &t.text();
            }
        }
    }
    text
}

fn related<'a>(rels: &'a Relationships, kind: &str) -> Option<&'a str> {
    rels.values()
        .find(|r| !r.external && r.kind == kind)
        .map(|r| r.target.as_str())
}

/// Opens the worksheet parts and lists features without an engine equivalent.
///
/// # Errors
/// Returns a file error for malformed packages or an unusable workbook.
pub fn read(bytes: &[u8]) -> Result<(Workbook, Vec<String>), Error> {
    read_with_prefix(bytes, "")
}

/// Uses a boundary-supplied prefix for new sheet and object identities.
///
/// # Errors
/// Returns the same file errors as [`read`].
pub fn read_with_prefix(bytes: &[u8], prefix: &str) -> Result<(Workbook, Vec<String>), Error> {
    let zip = Archive::new(bytes).map_err(Error::InvalidFile)?;
    let root = relationships(&zip, "")?;
    let path = related(&root, "officeDocument")
        .ok_or_else(|| Error::InvalidFile("missing Office document relationship".into()))?;
    let workbook = part(&zip, path)?;
    if !workbook.is(NS, "workbook") {
        return Err(Error::InvalidFile("expected an Excel workbook".into()));
    }
    let rels = relationships(&zip, path)?;
    let mut omitted = Omissions::new();
    workbook_omissions(&rels, &workbook, &mut omitted);
    let mut book = Workbook::without_sheets();
    book.formulas.set_defer_recalc(true);
    let mut strings = Vec::new();
    if let Some(path) = related(&rels, "sharedStrings") {
        strings = part(&zip, path)?
            .children_s("si")
            .map(|s| rich_text(s, &mut omitted))
            .collect();
    }
    let mut style_part = related(&rels, "styles")
        .map(|p| part(&zip, p))
        .transpose()?;
    let theme = related(&rels, "theme").map(|p| part(&zip, p)).transpose()?;
    let palette = colors::Palette::new(theme.as_ref(), style_part.as_ref());
    if theme.is_some() {
        book.theme = Some(palette.theme_colors());
    }
    let styles = style_part
        .as_mut()
        .map(|el| {
            palette.resolve(el, &mut omitted);
            styles::read(el, &mut omitted)
        })
        .unwrap_or_default();
    if !styles.default_font.is_empty() {
        validate_default_font(&styles.default_font)?;
        book.xlsx_default_font = Some(styles.default_font.clone());
    }
    let authors = related(&rels, "person")
        .map(|path| part(&zip, path).map(|el| comments::people(&el)))
        .transpose()?
        .unwrap_or_default();
    let mut drawings = Vec::new();
    let mut sheets = BTreeMap::new();
    for (index, s) in workbook
        .child_s("sheets")
        .into_iter()
        .flat_map(|s| s.children_s("sheet"))
        .enumerate()
    {
        let r = s
            .attr(REL, "id")
            .and_then(|id| rels.get(id))
            .ok_or_else(|| Error::InvalidFile("missing sheet relationship".into()))?;
        if r.kind != "worksheet" || r.external {
            omitted.insert(r.kind.clone());
            continue;
        }
        let id = format!("{prefix}sheet-{}", index + 1);
        book.add_sheet(id.clone(), s.a("name").unwrap_or("").into())?;
        let sheet = book.sheet_mut(&id)?;
        sheet.hidden = matches!(s.a("state"), Some("hidden" | "veryHidden"));
        if s.a("state") == Some("veryHidden") {
            omitted.insert("very hidden state (sheet is hidden)".into());
        }
        let mut root = part(&zip, &r.target)?;
        palette.resolve(&mut root, &mut omitted);
        unsupported_worksheet_parts(&root, &mut omitted);
        sheet.protection = protection::read(&root)?;
        grid::read(sheet, &root, &strings, &styles, &mut omitted)?;
        outline::read(sheet, &root);
        let sheet_rels = relationships(&zip, &r.target)?;
        if let Some(path) = related(&sheet_rels, "drawing") {
            drawings.push((id.clone(), path.to_owned()));
        }
        if let Some(path) = related(&sheet_rels, "threadedComment") {
            comments::read(&mut book, &id, &part(&zip, path)?, &authors, &mut omitted);
        }
        objects::read(&mut book, &id, &root, &zip, &sheet_rels, &mut omitted)?;
        print::read(&mut book, &id, &root, &mut omitted);
        rules::read(&mut book, &id, &root, &styles, &mut omitted);
        sheets.insert(index, id);
    }
    for (id, path) in drawings {
        drawings::read(&mut book, &id, &zip, &path, &mut omitted)?;
    }
    if book.sheets.is_empty() {
        return Err(Error::InvalidFile("no worksheets".into()));
    }
    if book.sheets.iter().all(|s| s.hidden) {
        book.sheets[0].hidden = false;
        omitted.insert("visibility of the first worksheet".into());
    }
    read_names(&mut book, &workbook, &sheets, prefix, &mut omitted);
    data_links::read(&mut book, &zip, &rels, &sheets, &mut omitted);
    protection::read_structure(&mut book, &workbook)?;
    finish_calculation(&mut book, &workbook, &mut omitted)?;
    Ok((book, omitted.into_iter().collect()))
}

fn finish_calculation(
    book: &mut Workbook,
    workbook: &Element,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    // First evaluate without the file cache so only results the engine cannot reproduce
    // persist. Rebuild with the retained results so dependent cells see them too.
    let caches: Vec<_> = book
        .sheets
        .iter_mut()
        .map(|s| std::mem::take(&mut s.cached))
        .collect();
    book.formulas.set_defer_recalc(false);
    book.formulas.rebuild(&book.sheets);
    book.refresh_subtotal_visibility(false);
    if let Some(mode) = workbook.child_s("calcPr").and_then(|e| e.a("calcMode")) {
        let mode = match mode {
            "manual" => CalculationMode::Manual,
            "autoNoTable" => CalculationMode::AutomaticExceptForDataTables,
            _ => CalculationMode::Automatic,
        };
        book.apply_op(Op::SetCalculationMode { mode })?;
    }
    let manual = book.calculation_mode() == CalculationMode::Manual;
    let mut fallback = false;
    for (index, cache) in caches.into_iter().enumerate() {
        for (at, value) in cache {
            let place = crate::formula::Place { sheet: index, at };
            let input = book.sheets[index].cells.get(&at);
            if let Some(input) = input
                && input.starts_with('=')
            {
                let result = book.formulas.value(place, input);
                if result != value
                    && (manual || book.formulas.needs_imported_result(place, &result))
                {
                    book.sheets[index].cached.insert(at, value.clone());
                    if manual {
                        book.formulas.seed_cache(place, &value);
                    } else {
                        fallback = true;
                        omitted.insert(
                            "calculation of unsupported formulas (last Excel result retained)"
                                .into(),
                        );
                    }
                }
            }
        }
    }
    if fallback {
        book.formulas.rebuild(&book.sheets);
        book.refresh_subtotal_visibility(false);
    }
    Ok(())
}

fn read_names(
    book: &mut Workbook,
    workbook: &Element,
    sheets: &BTreeMap<usize, String>,
    prefix: &str,
    omitted: &mut Omissions,
) {
    let mut names: Vec<_> = workbook
        .child_s("definedNames")
        .into_iter()
        .flat_map(|d| d.children_s("definedName"))
        .collect();
    names.sort_by_key(|n| (n.a("localSheetId"), n.a("name")));
    let mut count = 0;
    for name in names {
        let scope = name
            .a("localSheetId")
            .and_then(|v| v.parse().ok())
            .and_then(|i: usize| sheets.get(&i))
            .cloned();
        let sheet = scope.as_ref().unwrap_or(&book.sheets[0].id).clone();
        if print::name(book, &sheet, name, omitted) {
            continue;
        }
        let definition = DefinedName {
            id: format!("{prefix}name-{}", count + 1),
            name: name.a("name").unwrap_or("").into(),
            sheet,
            scope,
            refers_to: format!("={}", grid::formula_text(&name.text())),
            comment: name.a("comment").map(str::to_owned),
            anchor: None,
        };
        let label = definition.name.clone();
        if book.apply_op(Op::SetDefinedName { definition }).is_err() {
            omitted.insert(format!("defined name {label}"));
        } else {
            count += 1;
        }
    }
}

fn unsupported_worksheet_parts(root: &Element, omitted: &mut Omissions) {
    for el in root.elements() {
        if el.is(NS, "extLst") && el.elements().all(rules::is_bar_extension) {
            continue;
        }
        if !matches!(
            el.name.as_str(),
            "sheetPr"
                | "dimension"
                | "sheetViews"
                | "sheetFormatPr"
                | "cols"
                | "sheetProtection"
                | "protectedRanges"
                | "sheetData"
                | "autoFilter"
                | "mergeCells"
                | "conditionalFormatting"
                | "dataValidations"
                | "hyperlinks"
                | "printOptions"
                | "pageMargins"
                | "pageSetup"
                | "headerFooter"
                | "rowBreaks"
                | "colBreaks"
                | "drawing"
                | "legacyDrawing"
                | "tableParts"
        ) {
            omitted.insert(format!("worksheet {}", el.name));
        }
    }
}

fn workbook_omissions(rels: &Relationships, workbook: &Element, omitted: &mut Omissions) {
    for rel in rels.values() {
        if !(matches!(
            rel.kind.as_str(),
            "worksheet"
                | "sharedStrings"
                | "styles"
                | "theme"
                | "person"
                | "sheetMetadata"
                | "calcChain"
        ) || rel.kind == data_links::KIND && rel.target == data_links::PART)
        {
            omitted.insert(format!("workbook {}", rel.kind));
        }
    }
    if workbook
        .child_s("workbookPr")
        .is_some_and(|e| e.flag("date1904"))
    {
        omitted.insert("1904 date system (numeric serials retained)".into());
    }
}
