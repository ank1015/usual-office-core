mod comments;
mod drawing;
mod grid;
mod objects;
mod print;
mod rules;
mod styles;

use super::{NS, package::PKG};
use crate::{CalculationMode, Error, Workbook};
use styles::Catalog;
use usual_ooxml::{
    xml::{REL, Writer},
    zip,
};

pub(super) type Attributes = Vec<(&'static str, String)>;
pub(super) fn bit(value: bool) -> &'static str {
    if value { "1" } else { "0" }
}
pub(super) trait Xml {
    fn empty_attrs(&mut self, tag: &str, attrs: &Attributes);
    fn open_attrs(&mut self, tag: &str, attrs: &Attributes);
}
impl Xml for Writer {
    fn empty_attrs(&mut self, tag: &str, attrs: &Attributes) {
        self.empty(
            tag,
            &attrs
                .iter()
                .map(|(k, v)| (*k, v.as_str()))
                .collect::<Vec<_>>(),
        );
    }
    fn open_attrs(&mut self, tag: &str, attrs: &Attributes) {
        self.open(
            tag,
            &attrs
                .iter()
                .map(|(k, v)| (*k, v.as_str()))
                .collect::<Vec<_>>(),
        );
    }
}

struct Relations(Vec<(String, String, bool)>);
impl Relations {
    fn new() -> Self {
        Self(Vec::new())
    }
    fn add(&mut self, kind: &str, target: String, external: bool) -> String {
        self.0.push((
            if kind.starts_with("http") {
                kind.to_owned()
            } else {
                format!("{REL}/{kind}")
            },
            target,
            external,
        ));
        format!("rId{}", self.0.len())
    }
    fn xml(&self) -> Vec<u8> {
        let mut w = Writer::new();
        w.open("Relationships", &[("xmlns", PKG)]);
        for (i, (kind, target, external)) in self.0.iter().enumerate() {
            let mut a = vec![
                ("Id", format!("rId{}", i + 1)),
                ("Type", kind.clone()),
                ("Target", target.clone()),
            ];
            if *external {
                a.push(("TargetMode", "External".into()));
            }
            w.empty_attrs("Relationship", &a);
        }
        w.close("Relationships");
        w.finish()
    }
}
struct Package {
    zip: zip::Writer,
    types: Writer,
    comments: comments::Comments,
    tables: u32,
    charts: u32,
    images: u32,
}
impl Package {
    fn add(&mut self, name: &str, kind: &str, bytes: &[u8]) {
        self.zip.add(name, bytes);
        self.types.empty(
            "Override",
            &[("PartName", &format!("/{name}")), ("ContentType", kind)],
        );
    }
    fn sheet_part(&mut self, name: &str, kind: &str, bytes: &[u8]) {
        self.add(
            name,
            &format!("application/vnd.openxmlformats-officedocument.spreadsheetml.{kind}+xml"),
            bytes,
        );
    }
}

/// Writes the workbook as an Excel package and lists omitted features.
///
/// # Errors
/// Returns a file error when the model exceeds an Excel package limit.
#[allow(clippy::too_many_lines)]
pub fn write(book: &Workbook) -> Result<(Vec<u8>, Vec<String>), Error> {
    let mut p = Package {
        zip: zip::Writer::default(),
        types: Writer::new(),
        comments: comments::Comments::default(),
        tables: 0,
        charts: 0,
        images: 0,
    };
    p.types.open(
        "Types",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/content-types",
        )],
    );
    for (ext, kind) in [
        (
            "rels",
            "application/vnd.openxmlformats-package.relationships+xml",
        ),
        ("xml", "application/xml"),
    ] {
        p.types
            .empty("Default", &[("Extension", ext), ("ContentType", kind)]);
    }
    let mut root = Relations::new();
    root.add("officeDocument", "xl/workbook.xml".into(), false);
    p.zip.add("_rels/.rels", &root.xml());
    let mut rels = Relations::new();
    let mut w = Writer::new();
    w.open("workbook", &[("xmlns", NS), ("xmlns:r", REL)]);
    let active = book.sheets.iter().position(|s| !s.hidden).unwrap_or(0);
    super::protection::write_structure(&mut w, book);
    w.open("bookViews", &[]);
    w.empty("workbookView", &[("activeTab", &active.to_string())]);
    w.close("bookViews");
    w.open("sheets", &[]);
    let mut catalog = Catalog::default();
    catalog.default_font.clone_from(&book.xlsx_default_font);
    catalog.index(super::styles::Style::default());
    let mut omitted = super::Omissions::new();
    for (i, s) in book.sheets.iter().enumerate() {
        let n = i + 1;
        let target = format!("worksheets/sheet{n}.xml");
        let rid = rels.add("worksheet", target.clone(), false);
        w.empty(
            "sheet",
            &[
                ("name", &s.name),
                ("sheetId", &n.to_string()),
                ("state", if s.hidden { "hidden" } else { "visible" }),
                ("r:id", &rid),
            ],
        );
        let mut sheet_rels = Relations::new();
        let xml = grid::sheet(book, i, &mut p, &mut sheet_rels, &mut catalog, &mut omitted)?;
        p.sheet_part(&format!("xl/{target}"), "worksheet", &xml);
        if !sheet_rels.0.is_empty() {
            p.zip.add(
                &format!("xl/worksheets/_rels/sheet{n}.xml.rels"),
                &sheet_rels.xml(),
            );
        }
    }
    w.close("sheets");
    comments::people(&mut p, &mut rels);
    names(&mut w, book)?;
    w.empty(
        "calcPr",
        &[
            ("calcId", "191029"),
            (
                "calcMode",
                match book.calculation_mode() {
                    CalculationMode::Automatic => "auto",
                    CalculationMode::Manual => "manual",
                    CalculationMode::AutomaticExceptForDataTables => "autoNoTable",
                },
            ),
            ("fullCalcOnLoad", "1"),
        ],
    );
    w.close("workbook");
    if book.formulas.has_spills() {
        rels.add("sheetMetadata", "metadata.xml".into(), false);
        p.sheet_part(
            "xl/metadata.xml",
            "sheetMetadata",
            DYNAMIC_METADATA.as_bytes(),
        );
    }
    if let Some(links) = super::data_links::write(book) {
        rels.add(
            super::data_links::KIND,
            format!("../{}", super::data_links::PART),
            false,
        );
        p.zip.add(super::data_links::PART, &links);
    }
    rels.add("styles", "styles.xml".into(), false);
    p.sheet_part("xl/styles.xml", "styles", &catalog.xml());
    p.sheet_part("xl/workbook.xml", "sheet.main", &w.finish());
    p.zip.add("xl/_rels/workbook.xml.rels", &rels.xml());
    p.types.close("Types");
    p.zip.add("[Content_Types].xml", &p.types.finish());
    Ok((p.zip.finish(), omitted.into_iter().collect()))
}

fn names(w: &mut Writer, book: &Workbook) -> Result<(), Error> {
    w.open("definedNames", &[]);
    for name in book.defined_names() {
        let hidden = crate::is_link_name(&name.name);
        let mut a = vec![("name", name.name)];
        if let Some(id) = name.scope {
            a.push(("localSheetId", book.sheet_index(&id)?.to_string()));
        }
        if let Some(comment) = name.comment {
            a.push(("comment", comment));
        }
        if hidden {
            a.push(("hidden", "1".into()));
        }
        w.open_attrs("definedName", &a);
        w.fragment(&usual_ooxml::xml::escape(
            &crate::xlsx::grid::excel_formula(name.refers_to.trim_start_matches('=')),
        ));
        w.close("definedName");
    }
    for (i, s) in book.sheets.iter().enumerate() {
        print::names(w, i, s);
    }
    w.close("definedNames");
    Ok(())
}

const DYNAMIC_METADATA: &str = r#"<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">
<metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes>
<futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata>
<cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>"#;
