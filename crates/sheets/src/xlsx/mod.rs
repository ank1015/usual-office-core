//! Excel workbook interchange through the shared Office Open XML package reader.
mod append;
mod comments;
mod drawings;
pub use append::append;
mod grid;
mod objects;
mod outline;
mod package;
mod print;
mod rules;
mod styles;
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
    let mut book = Workbook::without_sheets();
    book.formulas.set_defer_recalc(true);
    let mut strings = Vec::new();
    if let Some(path) = related(&rels, "sharedStrings") {
        strings = part(&zip, path)?
            .children_s("si")
            .map(|s| rich_text(s, &mut omitted))
            .collect();
    }
    let styles = related(&rels, "styles")
        .map(|path| part(&zip, path).map(|el| styles::read(&el, &mut omitted)))
        .transpose()?
        .unwrap_or_default();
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
        let root = part(&zip, &r.target)?;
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
    for (i, name) in workbook
        .child_s("definedNames")
        .into_iter()
        .flat_map(|d| d.children_s("definedName"))
        .enumerate()
    {
        let scope = name
            .a("localSheetId")
            .and_then(|v| v.parse().ok())
            .and_then(|i: usize| sheets.get(&i))
            .cloned();
        let sheet = scope.as_ref().unwrap_or(&book.sheets[0].id).clone();
        if print::name(&mut book, &sheet, name, &mut omitted) {
            continue;
        }
        let definition = DefinedName {
            id: format!("{prefix}name-{}", i + 1),
            name: name.a("name").unwrap_or("").into(),
            sheet,
            scope,
            refers_to: format!("={}", name.text()),
            comment: name.a("comment").map(str::to_owned),
            anchor: None,
        };
        let label = definition.name.clone();
        if book.apply_op(Op::SetDefinedName { definition }).is_err() {
            omitted.insert(format!("defined name {label}"));
        }
    }
    book.formulas.set_defer_recalc(false);
    book.formulas.rebuild(&book.sheets);
    if let Some(mode) = workbook.child_s("calcPr").and_then(|e| e.a("calcMode")) {
        let mode = match mode {
            "manual" => CalculationMode::Manual,
            "autoNoTable" => CalculationMode::AutomaticExceptForDataTables,
            _ => CalculationMode::Automatic,
        };
        book.apply_op(Op::SetCalculationMode { mode })?;
    }
    Ok((book, omitted.into_iter().collect()))
}
