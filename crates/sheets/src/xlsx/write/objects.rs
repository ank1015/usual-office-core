use super::{Package, Relations, Xml, bit};
use crate::{
    Error, TableStyleFamily, Workbook, range_a1,
    sheet::Sheet,
    xlsx::{NS, Omissions},
};
use usual_ooxml::xml::Writer;

pub(super) fn links(w: &mut Writer, s: &Sheet, rels: &mut Relations) {
    if s.objects.links.is_empty() {
        return;
    }
    w.open("hyperlinks", &[]);
    for (at, url) in &s.objects.links {
        if let Some(loc) = url.strip_prefix('#') {
            w.empty("hyperlink", &[("ref", &at.to_a1()), ("location", loc)]);
        } else {
            let rid = rels.add("hyperlink", url.clone(), true);
            w.empty("hyperlink", &[("ref", &at.to_a1()), ("r:id", &rid)]);
        }
    }
    w.close("hyperlinks");
}
pub(super) fn filter(w: &mut Writer, s: &Sheet, omitted: &mut Omissions) {
    if let Some(f) = &s.objects.filter {
        w.empty("autoFilter", &[("ref", &range_a1(f.range))]);
        if !f.criteria.is_empty() {
            omitted.insert("filter criteria".into());
        }
    }
}
pub(super) fn tables(
    w: &mut Writer,
    book: &Workbook,
    s: &Sheet,
    p: &mut Package,
    rels: &mut Relations,
) -> Result<(), Error> {
    let tables = book.tables(&s.id)?;
    if tables.is_empty() {
        return Ok(());
    }
    w.open("tableParts", &[("count", &tables.len().to_string())]);
    for t in tables {
        p.tables += 1;
        let n = p.tables;
        let filename = format!("tables/table{n}.xml");
        let rid = rels.add("table", format!("../{filename}"), false);
        w.empty("tablePart", &[("r:id", &rid)]);
        let mut x = Writer::new();
        x.open(
            "table",
            &[
                ("xmlns", NS),
                ("id", &n.to_string()),
                ("name", &t.name),
                ("displayName", &t.name),
                ("ref", &range_a1(t.range)),
                ("headerRowCount", bit(t.has_header)),
                ("totalsRowShown", "0"),
            ],
        );
        if t.has_header {
            x.empty("autoFilter", &[("ref", &range_a1(t.range))]);
        }
        x.open("tableColumns", &[("count", &t.columns.len().to_string())]);
        for (i, c) in t.columns.iter().enumerate() {
            x.empty(
                "tableColumn",
                &[("id", &(i + 1).to_string()), ("name", &c.name)],
            );
        }
        x.close("tableColumns");
        let mut a = vec![("showRowStripes", "1".into())];
        if let Some(style) = t.style.preset {
            let family = match style.family {
                TableStyleFamily::Light => "Light",
                TableStyleFamily::Medium => "Medium",
                TableStyleFamily::Dark => "Dark",
            };
            a.push(("name", format!("TableStyle{family}{}", style.index)));
        }
        x.empty_attrs("tableStyleInfo", &a);
        x.close("table");
        p.sheet_part(&format!("xl/{filename}"), "table", &x.finish());
    }
    w.close("tableParts");
    Ok(())
}
pub(super) fn notes(s: &Sheet, i: usize, p: &mut Package, rels: &mut Relations) {
    if s.objects.notes.is_empty() {
        return;
    }
    let filename = format!("comments{}.xml", i + 1);
    rels.add("comments", format!("../{filename}"), false);
    let mut x = Writer::new();
    x.open("comments", &[("xmlns", NS)]);
    x.open("authors", &[]);
    x.leaf("author", &[], "Usual Office");
    x.close("authors");
    x.open("commentList", &[]);
    for (at, note) in &s.objects.notes {
        x.open("comment", &[("ref", &at.to_a1()), ("authorId", "0")]);
        x.open("text", &[]);
        x.leaf("t", &[("xml:space", "preserve")], note);
        x.close("text");
        x.close("comment");
    }
    x.close("commentList");
    x.close("comments");
    p.sheet_part(&format!("xl/{filename}"), "comments", &x.finish());
}
