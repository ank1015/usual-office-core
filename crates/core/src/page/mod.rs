//! A page: a tab of the workbook that is a web page of its own, its HTML with its styles and
//! scripts (decision 0021).
//!
//! A page has no cells (decision 0020): what it shows of the workbook, its scripts read from
//! sheets, by the cells' addresses (decision 0026).

mod edit;
pub(crate) mod html;
mod sites;

use serde::{Deserialize, Serialize};

use crate::sheet::Sheet;
use crate::transform::names::{self, Kept, Kind, On, Paste, Places};
use crate::{
    CellRef, ChartAnchor, ClipboardRange, ClipboardValidation, DataAxis, DataRange, DataValidation,
    Error, Op, PivotTable, Range, Restore, SheetKind, Slicer, Workbook,
};

pub use edit::StyleChanges;
pub(crate) use edit::{Edit, apply_onto, gone_ids, ids_in, is_valid_id as is_element_id};
pub use sites::MAX_ALLOWED_DOMAINS;
pub(crate) use sites::is_list as is_domain_list;

/// The element at `index` of `html`, as people would say it: its kind, and the start of its
/// text, as "the heading “Quarter summary”".
pub(crate) fn said(html: &str, index: usize) -> String {
    let document = html::Document::read(html);
    let Some(element) = document.elements.get(index) else {
        return "an element".to_owned();
    };
    let kind = match element.name.as_str() {
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => "the heading",
        "p" => "the paragraph",
        "img" => "the image",
        "a" => "the link",
        "button" => "the button",
        "section" | "article" | "header" | "footer" | "main" | "aside" | "nav" => "the section",
        "table" => "the table",
        "ul" | "ol" => "the list",
        "li" => "the list item",
        "body" => "the page's body",
        "svg" => "the drawing",
        "span" | "b" | "strong" | "i" | "em" | "small" | "label" => "the text",
        _ => "the box",
    };
    // Its text: what is between tags, but not in scripts or styles.
    let mut text = String::new();
    let inner = &html[element.content.clone()];
    let mut in_tag = false;
    for c in inner.chars() {
        match c {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                text.push(' ');
            }
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    let text = html::decode(&text.split_whitespace().collect::<Vec<_>>().join(" "));
    if text.is_empty() {
        if let Some(alt) = element.attribute("alt").filter(|a| !a.value.is_empty()) {
            return format!("{kind} “{}”", clip(&alt.value));
        }
        return kind.to_owned();
    }
    format!("{kind} “{}”", clip(&text))
}

fn clip(text: &str) -> String {
    const SAID: usize = 40;
    match text.char_indices().nth(SAID) {
        None => text.to_owned(),
        Some((at, _)) => format!("{}…", &text[..at]),
    }
}

/// The attribute that holds an element's ID (decision 0022).
pub(crate) const ID: &str = "data-uid";

/// The most a page's HTML holds, in UTF-8 bytes (1 MiB).
pub const MAX_PAGE_HTML_BYTES: usize = 1024 * 1024;

/// A page's content.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", from = "PageRead")]
pub struct Page {
    /// The whole page: a document (`<!doctype html>…`) or a fragment, with its `<style>` and
    /// `<script>`s. Run in a frame of its own, with no network.
    pub html: String,
}

// A page as it is read: as it is written, or as a file or change made before decision 0026
// has it, with its bindings, which are dropped.
#[derive(Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PageRead {
    /// The whole page: a document (`<!doctype html>…`) or a fragment, with its `<style>` and
    /// `<script>`s. Run in a frame of its own, with no network.
    html: String,
    /// The named ranges a page kept before decision 0026: read, and dropped.
    #[serde(default, rename = "bindings")]
    #[cfg_attr(feature = "schema", schemars(skip))]
    _bindings: serde::de::IgnoredAny,
}

impl From<PageRead> for Page {
    fn from(page: PageRead) -> Self {
        Self { html: page.html }
    }
}

impl Workbook {
    /// Adds a tab of a kind after the last: a sheet, a page with nothing on it, or a document
    /// of one empty paragraph.
    pub(crate) fn add_tab(
        &mut self,
        id: String,
        name: String,
        kind: SheetKind,
    ) -> Result<(), Error> {
        self.add_sheet(id, name)?;
        let tab = self.sheets.last_mut().expect("just added");
        tab.kind = kind;
        match kind {
            SheetKind::Sheet => {}
            SheetKind::Html => tab.page = Some(Page::default()),
            SheetKind::Doc => tab.doc = Some(crate::doc::Doc::default()),
        }
        Ok(())
    }

    /// Makes a page's content this.
    pub(crate) fn set_page(&mut self, sheet: &str, html: &str) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        if self.sheets[index].kind != SheetKind::Html {
            return Err(Error::NotAPage(self.sheets[index].name.clone()));
        }
        if html.len() > MAX_PAGE_HTML_BYTES {
            return Err(Error::InvalidPage("a page's HTML must fit in 1 MiB"));
        }
        // Every element shown as itself has an ID (decision 0022).
        let html = edit::numbered(html);
        if html.len() > MAX_PAGE_HTML_BYTES {
            return Err(Error::InvalidPage("a page's HTML must fit in 1 MiB"));
        }
        self.sheets[index].page = Some(Page { html });
        Ok(())
    }

    /// Makes an edit to an element of a page.
    pub(crate) fn edit_page(&mut self, op: &Op) -> Result<(), Error> {
        let (sheet, edit) = Edit::of(op).expect("an element's operation");
        let index = self.sheet_index(sheet)?;
        let tab = &self.sheets[index];
        let page = tab
            .page
            .as_ref()
            .ok_or_else(|| Error::NotAPage(tab.name.clone()))?;
        let html = edit::apply(&page.html, edit)?;
        if let Some(page) = &mut self.sheets[index].page {
            page.html = html;
        }
        Ok(())
    }

    /// The operation that undoes an edit to an element exactly, made before it: `None` when
    /// it is undone by putting the page back whole.
    pub(crate) fn page_inverse(&self, op: &Op) -> Option<Op> {
        let (sheet, edit) = Edit::of(op)?;
        let page = self.sheet(sheet).ok()?.page.as_ref()?;
        edit::inverse(sheet, &page.html, edit)
    }

    /// A page's content.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no tab has the ID, [`Error::NotAPage`] when it is not a page.
    pub fn page(&self, sheet: &str) -> Result<Page, Error> {
        let tab = &self.sheets[self.sheet_index(sheet)?];
        tab.page
            .clone()
            .ok_or_else(|| Error::NotAPage(tab.name.clone()))
    }

    /// A tab that is a grid of cells.
    pub(crate) fn grid(&self, id: &str) -> Result<&Sheet, Error> {
        let tab = self.sheet(id)?;
        if tab.kind == SheetKind::Sheet {
            Ok(tab)
        } else {
            Err(Error::NotAGrid(tab.name.clone()))
        }
    }

    /// Refuses an operation on the cells, rows, columns or objects of a tab that has none
    /// (decision 0020): one check, here, for every operation but those on tabs themselves.
    pub(crate) fn check_grids(&self, op: &Op) -> Result<(), Error> {
        match op {
            Op::AddSheet { .. }
            | Op::AddTab { .. }
            | Op::SetPage { .. }
            | Op::SetElementStyle { .. }
            | Op::SetElementText { .. }
            | Op::SetElementContent { .. }
            | Op::SetElementAttribute { .. }
            | Op::SetElementTag { .. }
            | Op::InsertElement { .. }
            | Op::RemoveElement { .. }
            | Op::MoveElement { .. }
            | Op::SetPageStyle { .. }
            | Op::SetPageBinding {}
            | Op::InsertText { .. }
            | Op::DeleteText { .. }
            | Op::FormatText { .. }
            | Op::SplitParagraph { .. }
            | Op::JoinParagraphs { .. }
            | Op::SetParagraph { .. }
            | Op::InsertParagraphs { .. }
            | Op::RemoveParagraphs { .. }
            | Op::SetDocPage { .. }
            | Op::InsertTable { .. }
            | Op::InsertTableRows { .. }
            | Op::RemoveTableRows { .. }
            | Op::InsertTableColumns { .. }
            | Op::RemoveTableColumns { .. }
            | Op::MergeTableCells { .. }
            | Op::SplitTableCell { .. }
            | Op::SetTable { .. }
            | Op::SetTableCell { .. }
            | Op::RestoreDocTable { .. }
            | Op::SetSheetTable { .. }
            | Op::ConvertSheetTable { .. }
            | Op::SetToc { .. }
            | Op::InsertNote { .. }
            | Op::RestoreDocNote { .. }
            | Op::AcceptSuggestions { .. }
            | Op::RejectSuggestions { .. }
            | Op::SetCommentRange { .. }
            | Op::RestoreDocPage { .. }
            | Op::SetDocPart { .. }
            | Op::SetDoc { .. }
            | Op::AddComment {
                anchor: crate::CommentAnchor::Text(_),
                ..
            }
            | Op::AddComment {
                element: Some(_), ..
            }
            | Op::RenameSheet { .. }
            | Op::RemoveSheet { .. }
            | Op::SetSheetColor { .. }
            | Op::HideSheet { .. }
            | Op::ShowSheet { .. }
            | Op::MoveSheet { .. }
            | Op::DuplicateSheet { .. }
            | Op::Restore(_)
            | Op::ReplaceWorkbook { .. } => return Ok(()),
            _ => {}
        }
        if self.sheets.iter().all(|tab| tab.kind == SheetKind::Sheet) {
            return Ok(());
        }
        let mut named = Named::default();
        let _ = names::visit(&mut op.clone(), &mut named);
        for id in named.sheets {
            if self.sheet_index(&id).is_ok() {
                self.grid(&id)?;
            }
        }
        Ok(())
    }
}

/// The sheets an operation names, found by [`names::visit`].
#[derive(Default)]
struct Named {
    sheets: Vec<String>,
}

impl Named {
    fn on(&mut self, on: On) {
        if let On::Sheet(sheet) = on {
            self.sheets.push(sheet.to_owned());
        }
    }
}

impl Places for Named {
    fn sheet(&mut self, sheet: &str) -> Kept {
        self.sheets.push(sheet.to_owned());
        Ok(())
    }
    fn home(&mut self, sheet: &mut String) {
        self.sheets.push(sheet.clone());
    }
    fn position(&mut self, _: &str, _: &mut u32) {}
    fn object(&mut self, _: Kind, sheet: Option<&str>, _: &str) -> Kept {
        self.sheets.extend(sheet.map(str::to_owned));
        Ok(())
    }
    fn cell(&mut self, on: On, _: &mut CellRef) -> Kept {
        self.on(on);
        Ok(())
    }
    fn cell_or(&mut self, on: On, _: &mut CellRef, _: Option<CellRef>) {
        self.on(on);
    }
    fn area(&mut self, on: On, _: &mut Range) -> Kept {
        self.on(on);
        Ok(())
    }
    fn areas(&mut self, on: On, _: &mut Vec<Range>) -> Kept {
        self.on(on);
        Ok(())
    }
    fn block(&mut self, on: On, _: &mut Range) -> Kept {
        self.on(on);
        Ok(())
    }
    fn table(&mut self, on: On, _: &mut Range) -> Kept {
        self.on(on);
        Ok(())
    }
    fn anchor(&mut self, on: On, _: &mut ChartAnchor) {
        self.on(on);
    }
    fn lines(&mut self, on: On, _: DataAxis, _: &mut u32, _: &mut u32) -> Kept {
        self.on(on);
        Ok(())
    }
    fn each_line(&mut self, on: On, _: DataAxis, _: &mut u32, _: &mut u32) -> Kept {
        self.on(on);
        Ok(())
    }
    fn line(&mut self, on: On, _: DataAxis, _: &mut u32) -> Kept {
        self.on(on);
        Ok(())
    }
    fn leading(&mut self, on: On, _: DataAxis, _: &mut u32) {
        self.on(on);
    }
    fn line_of(&mut self, on: On, _: Range, _: DataAxis, _: &mut u32) -> Kept {
        self.on(on);
        Ok(())
    }
    fn filter_column(&mut self, sheet: &str, _: &mut u32) -> Kept {
        self.sheet(sheet)
    }
    fn table_column(&mut self, _: &str, _: &mut u32) -> Kept {
        Ok(())
    }
    fn insertion(&mut self, on: On, _: DataAxis, _: bool, _: &mut Range) -> Kept {
        self.on(on);
        Ok(())
    }
    fn deletion(&mut self, on: On, _: DataAxis, _: bool, _: &mut Range) -> Kept {
        self.on(on);
        Ok(())
    }
    fn table_lines(&mut self, _: &str, _: DataAxis, _: &mut u32, _: &mut u32) -> Kept {
        Ok(())
    }
    fn data(&mut self, data: &mut DataRange) -> Kept {
        self.sheet(&data.sheet)
    }
    fn formula(&mut self, home: On, _: &mut String) {
        self.on(home);
    }
    fn definition(&mut self, home: On, _: &mut String) {
        self.on(home);
    }
    fn validation(&mut self, sheet: &str, _: &mut Range, _: &mut Option<DataValidation>) -> Kept {
        self.sheet(sheet)
    }
    fn snapshot(&mut self, sheet: &str, _: &mut CellRef, _: &mut ClipboardRange, _: Paste) -> Kept {
        self.sheet(sheet)
    }
    fn validations(
        &mut self,
        sheet: &str,
        _: &mut CellRef,
        _: &mut Range,
        _: &mut Vec<ClipboardValidation>,
    ) -> Kept {
        self.sheet(sheet)
    }
    fn pivot(&mut self, sheet: &str, _: &mut PivotTable) -> Kept {
        self.sheet(sheet)
    }
    fn slicer(&mut self, sheet: &str, _: &mut Slicer) -> Kept {
        self.sheet(sheet)
    }
    fn restore(&mut self, _: &mut Restore) -> Kept {
        Ok(())
    }
}
