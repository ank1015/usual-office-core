use super::{
    Omissions, SpreadsheetElement,
    package::{Relationship, Relationships, part},
    rich_text,
};
use crate::{
    CellRef, Error, Op, TableStyle, TableStyleFamily, TableStylePreset, Workbook, parse_range,
};
use usual_ooxml::{
    xml::{Element, REL},
    zip::Archive,
};

pub(super) fn read(
    book: &mut Workbook,
    id: &str,
    root: &Element,
    zip: &Archive<'_>,
    rels: &Relationships,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    links(book, id, root, rels, omitted);
    if let Some(filter) = root.child_s("autoFilter") {
        super::filters::read(book, id, filter, omitted);
    }
    for r in table_parts(root, rels, omitted)
        .into_iter()
        .chain(rels.values().filter(|r| r.kind != "table"))
    {
        if r.external {
            continue;
        }
        match r.kind.as_str() {
            "table" => {
                let t = part(zip, &r.target)?;
                let Some(range) = t.a("ref").and_then(|s| parse_range(s).ok()) else {
                    omitted.insert("invalid table range".into());
                    continue;
                };
                let table = format!("{id}-table-{}", book.sheet(id)?.objects.tables.len() + 1);
                let name = t.a("displayName").or(t.a("name")).unwrap_or("");
                if book
                    .apply_op(Op::AddTable {
                        sheet: id.into(),
                        id: table.clone(),
                        range,
                        name: name.into(),
                        has_header: t.a("headerRowCount") != Some("0"),
                    })
                    .is_err()
                {
                    omitted.insert(format!("table {name}"));
                    continue;
                }
                for (index, col) in t
                    .child_s("tableColumns")
                    .into_iter()
                    .flat_map(|e| e.children_s("tableColumn"))
                    .enumerate()
                {
                    if let Some(name) = col.a("name") {
                        let _ = book.apply_op(Op::SetTableColumn {
                            table: table.clone(),
                            column: index as u32,
                            name: Some(name.into()),
                            column_type: None,
                        });
                    }
                }
                if let Some(el) = t.child_s("tableStyleInfo") {
                    let named = el.a("name").and_then(preset);
                    if named.is_none() && el.a("name").is_some_and(|n| !n.is_empty()) {
                        omitted.insert("custom table style".into());
                    }
                    book.apply_op(Op::SetTableStyle {
                        table,
                        style: TableStyle {
                            preset: named,
                            color: None,
                            show_first_column: el.flag("showFirstColumn").then_some(true),
                            show_last_column: el.flag("showLastColumn").then_some(true),
                            show_row_stripes: (!el.flag("showRowStripes")).then_some(false),
                            show_column_stripes: el.flag("showColumnStripes").then_some(true),
                            ..Default::default()
                        },
                    })?;
                }
                if let Some(filter) = t.child_s("autoFilter")
                    && filter.child_s("filterColumn").is_some()
                {
                    if book.sheet(id)?.objects.filter.is_none() {
                        super::filters::read(book, id, filter, omitted);
                    } else {
                        omitted.insert("additional table filter criteria".into());
                    }
                }
                if t.a("totalsRowCount") == Some("1") {
                    omitted.insert("table totals row settings".into());
                }
            }
            "comments" => {
                let notes = part(zip, &r.target)?;
                read_notes(book, id, &notes, omitted);
            }
            "threadedComment" | "drawing" | "vmlDrawing" | "hyperlink" => (),
            kind => {
                omitted.insert(kind.to_owned());
            }
        }
    }
    Ok(())
}
fn table_parts<'a>(
    root: &Element,
    rels: &'a Relationships,
    omitted: &mut Omissions,
) -> Vec<&'a Relationship> {
    let mut table_parts = Vec::new();
    for el in root
        .child_s("tableParts")
        .into_iter()
        .flat_map(|e| e.children_s("tablePart"))
    {
        if let Some(rel) = el
            .attr(REL, "id")
            .and_then(|rid| rels.get(rid))
            .filter(|r| !r.external && r.kind == "table")
        {
            table_parts.push(rel);
        } else {
            omitted.insert("missing table relationship".into());
        }
    }
    table_parts
}

fn preset(name: &str) -> Option<TableStylePreset> {
    for (prefix, family) in [
        ("TableStyleLight", TableStyleFamily::Light),
        ("TableStyleMedium", TableStyleFamily::Medium),
        ("TableStyleDark", TableStyleFamily::Dark),
    ] {
        if let Some(n) = name.strip_prefix(prefix) {
            let p = TableStylePreset {
                family,
                index: n.parse().ok()?,
            };
            p.check().ok()?;
            return Some(p);
        }
    }
    None
}

fn links(
    book: &mut Workbook,
    id: &str,
    root: &Element,
    rels: &Relationships,
    omitted: &mut Omissions,
) {
    let mut apply = |op, what: &str| {
        if book.apply_op(op).is_err() {
            omitted.insert(what.into());
        }
    };
    for el in root
        .child_s("hyperlinks")
        .into_iter()
        .flat_map(|h| h.children_s("hyperlink"))
    {
        let Some(at) = el.a("ref").and_then(|s| CellRef::from_a1(s).ok()) else {
            continue;
        };
        let mut target = el
            .attr(REL, "id")
            .and_then(|r| rels.get(r))
            .filter(|r| r.external && r.kind == "hyperlink")
            .map(|r| r.target.clone())
            .unwrap_or_default();
        if let Some(loc) = el.a("location") {
            target.push('#');
            target.push_str(loc);
        }
        apply(
            Op::SetLink {
                sheet: id.into(),
                row: at.row,
                col: at.col,
                url: Some(target),
                text: None,
            },
            "hyperlink",
        );
    }
}

fn read_notes(book: &mut Workbook, id: &str, notes: &Element, omitted: &mut Omissions) {
    for note in notes
        .child_s("commentList")
        .into_iter()
        .flat_map(|l| l.children_s("comment"))
    {
        if let (Some(at), Some(text)) = (
            note.a("ref").and_then(|s| CellRef::from_a1(s).ok()),
            note.child_s("text"),
        ) {
            let text = rich_text(text, omitted);
            if book
                .apply_op(Op::SetNote {
                    sheet: id.into(),
                    row: at.row,
                    col: at.col,
                    text: Some(text),
                })
                .is_err()
            {
                omitted.insert("cell note".into());
            }
        }
    }
}
