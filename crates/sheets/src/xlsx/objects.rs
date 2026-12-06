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
                read_table(book, id, &t, omitted)?;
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
fn read_table(
    book: &mut Workbook,
    id: &str,
    t: &Element,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    let Some(range) = t.a("ref").and_then(|s| parse_range(s).ok()) else {
        omitted.insert("invalid table range".into());
        return Ok(());
    };
    let table = format!("{id}-table-{}", book.sheet(id)?.objects.tables.len() + 1);
    let has_header = t.a("headerRowCount") != Some("0");
    let name = t.a("displayName").or(t.a("name")).unwrap_or("");
    if book
        .apply_op(Op::AddTable {
            sheet: id.into(),
            id: table.clone(),
            range,
            name: name.into(),
            has_header,
        })
        .is_err()
    {
        omitted.insert(format!("table {name}"));
        return Ok(());
    }
    let totals = t.a("totalsRowCount") == Some("1") && range.start_row < range.end_row;
    let filter = t.child_s("autoFilter");
    let width = (range.end_col - range.start_col + 1) as usize;
    let hidden_buttons = filter.is_some_and(|f| {
        f.children_s("filterColumn")
            .filter(|c| c.flag("hiddenButton") || c.a("showButton") == Some("0"))
            .count()
            == width
    });
    let mut style = TableStyle {
        total_row: totals.then_some(true),
        filter_button: ((has_header && filter.is_none()) || hidden_buttons).then_some(false),
        ..Default::default()
    };
    let data = style.filter_range(range);
    let mut saved = Vec::new();
    let mut has_saved = false;
    for (index, col) in t
        .child_s("tableColumns")
        .into_iter()
        .flat_map(|e| e.children_s("tableColumn"))
        .take(width)
        .enumerate()
    {
        let column = range.start_col + index as u32;
        let input = super::table_totals::read(col, data, has_header, column);
        if totals {
            if !input.is_empty() && book.cell(id, range.end_row, column)?.is_none() {
                book.set_cell(id, range.end_row, column, input)?;
            }
        } else {
            has_saved |= col.a("totalsRowFunction").is_some()
                || col.a("totalsRowLabel").is_some()
                || !input.is_empty();
            saved.push(input);
        }
        if let Some(name) = col.a("name") {
            let result = if has_header {
                book.import_table_header(&table, index as u32, name.into())
            } else {
                book.apply_op(Op::SetTableColumn {
                    table: table.clone(),
                    column: index as u32,
                    name: Some(name.into()),
                    column_type: None,
                })
            };
            if result.is_err() {
                omitted.insert("table column name".into());
            }
        }
    }
    if has_saved {
        style.saved_totals = Some(saved);
    }
    read_style(t, &mut style, omitted);
    book.apply_op(Op::SetTableStyle { table, style })?;
    if let Some(filter) = t.child_s("autoFilter")
        && filter
            .children_s("filterColumn")
            .any(|c| c.elements().next().is_some())
    {
        if book.sheet(id)?.objects.filter.is_none() {
            super::filters::read(book, id, filter, omitted);
        } else {
            omitted.insert("additional table filter criteria".into());
        }
    }
    Ok(())
}

fn read_style(t: &Element, style: &mut TableStyle, omitted: &mut Omissions) {
    if let Some(el) = t.child_s("tableStyleInfo") {
        let named = el.a("name").and_then(preset);
        if named.is_none() && el.a("name").is_some_and(|n| !n.is_empty()) {
            omitted.insert("custom table style".into());
        }
        style.preset = named;
        style.cleared = (el.a("name") == Some("")).then_some(true);
        style.show_first_column = el.flag("showFirstColumn").then_some(true);
        style.show_last_column = el.flag("showLastColumn").then_some(true);
        style.show_row_stripes = (!el.flag("showRowStripes")).then_some(false);
        style.show_column_stripes = el.flag("showColumnStripes").then_some(true);
    }
    if let Some(alt) = t
        .child_s("extLst")
        .into_iter()
        .flat_map(|l| l.children_s("ext"))
        .find_map(|e| e.child(super::table_totals::X14, "table"))
    {
        style.alt_title = alt.a("altText").map(str::to_owned);
        style.alt_text = alt.a("altTextSummary").map(str::to_owned);
    }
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
    let authors: Vec<_> = notes
        .child_s("authors")
        .into_iter()
        .flat_map(|list| list.children_s("author"))
        .map(Element::text)
        .collect();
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
            } else if let Some(author) = note
                .a("authorId")
                .and_then(|v| v.parse::<usize>().ok())
                .and_then(|i| authors.get(i))
                && book.restore_note_author(id, at, author.clone()).is_err()
            {
                omitted.insert("cell note author".into());
            }
        }
    }
}
