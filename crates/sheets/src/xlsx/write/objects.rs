use super::{Package, Relations, Xml, bit};
use crate::{
    Error, TableStyleFamily, Workbook, range_a1,
    sheet::Sheet,
    xlsx::{NS, Omissions},
};
use usual_ooxml::xml::Writer;

pub(super) fn links(xml: &mut Writer, sheet: &Sheet, rels: &mut Relations) {
    if sheet.objects.links.is_empty() {
        return;
    }
    xml.open("hyperlinks", &[]);
    for (at, url) in &sheet.objects.links {
        if let Some(loc) = url.strip_prefix('#') {
            xml.empty("hyperlink", &[("ref", &at.to_a1()), ("location", loc)]);
        } else {
            let rid = rels.add("hyperlink", url.clone(), true);
            xml.empty("hyperlink", &[("ref", &at.to_a1()), ("r:id", &rid)]);
        }
    }
    xml.close("hyperlinks");
}
pub(super) fn filter(xml: &mut Writer, book: &Workbook, sheet: &Sheet, omitted: &mut Omissions) {
    let Some(f) = &sheet.objects.filter else {
        return;
    };
    if sheet
        .objects
        .tables
        .iter()
        .all(|t| t.style.filter_range(t.range) != f.range)
    {
        filter_body(xml, book, sheet, f, omitted, false);
    }
}
fn filter_body(
    xml: &mut Writer,
    book: &Workbook,
    sheet: &Sheet,
    f: &crate::Filter,
    omitted: &mut Omissions,
    hidden_buttons: bool,
) {
    use crate::Condition as C;
    xml.open("autoFilter", &[("ref", &range_a1(f.range))]);
    for c in &f.criteria {
        let col = (c.column - f.range.start_col).to_string();
        let mut attrs = vec![("colId", col.as_str())];
        if hidden_buttons {
            attrs.push(("hiddenButton", "1"));
        }
        xml.open("filterColumn", &attrs);
        if let Some(condition) = &c.criteria.condition {
            let parts: Vec<(&str, String)> = match condition {
                C::GreaterThan { value } => vec![("greaterThan", value.to_string())],
                C::GreaterThanOrEqualTo { value } => {
                    vec![("greaterThanOrEqual", value.to_string())]
                }
                C::LessThan { value } => vec![("lessThan", value.to_string())],
                C::LessThanOrEqualTo { value } => vec![("lessThanOrEqual", value.to_string())],
                C::EqualTo { value } => vec![("equal", value.to_string())],
                C::NotEqualTo { value } => vec![("notEqual", value.to_string())],
                C::TextIsExactly { value } => vec![("equal", value.clone())],
                C::IsEmpty => vec![("equal", String::new())],
                C::IsNotEmpty => vec![("notEqual", String::new())],
                C::Between { low, high } => vec![
                    ("greaterThanOrEqual", low.to_string()),
                    ("lessThanOrEqual", high.to_string()),
                ],
                _ => {
                    omitted.insert("filter comparison".into());
                    Vec::new()
                }
            };
            if !parts.is_empty() {
                xml.open("customFilters", &[("and", bit(parts.len() > 1))]);
                for (op, v) in parts {
                    xml.empty("customFilter", &[("operator", op), ("val", &v)]);
                }
                xml.close("customFilters");
            }
            if !c.criteria.hidden_values.is_empty() {
                omitted.insert("value checklist combined with a filter comparison".into());
            }
        } else if !c.criteria.hidden_values.is_empty() {
            let mut shown = crate::xlsx::filters::values(book, &sheet.id, f.range, c.column);
            for v in &c.criteria.hidden_values {
                shown.remove(v);
            }
            let blank = shown.remove("");
            xml.open("filters", &[("blank", bit(blank))]);
            for v in shown {
                xml.empty("filter", &[("val", &v)]);
            }
            xml.close("filters");
        }
        if c.criteria.color.is_some() {
            omitted.insert("filter by colour".into());
        }
        xml.close("filterColumn");
    }
    if hidden_buttons {
        let used: std::collections::BTreeSet<_> = f.criteria.iter().map(|c| c.column).collect();
        for col in f.range.start_col..=f.range.end_col {
            if !used.contains(&col) {
                xml.empty(
                    "filterColumn",
                    &[
                        ("colId", &(col - f.range.start_col).to_string()),
                        ("hiddenButton", "1"),
                    ],
                );
            }
        }
    }
    xml.close("autoFilter");
}
pub(super) fn tables(
    xml: &mut Writer,
    book: &Workbook,
    sheet: &Sheet,
    package: &mut Package,
    rels: &mut Relations,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    let tables = book.tables(&sheet.id)?;
    if tables.is_empty() {
        return Ok(());
    }
    xml.open("tableParts", &[("count", &tables.len().to_string())]);
    for t in tables {
        package.tables += 1;
        let n = package.tables;
        let filename = format!("tables/table{n}.xml");
        let rid = rels.add("table", format!("../{filename}"), false);
        xml.empty("tablePart", &[("r:id", &rid)]);
        let mut drawing_xml = Writer::new();
        drawing_xml.open(
            "table",
            &[
                ("xmlns", NS),
                ("id", &n.to_string()),
                ("name", &t.name),
                ("displayName", &t.name),
                ("ref", &range_a1(t.range)),
                ("headerRowCount", bit(t.has_header)),
                ("totalsRowShown", bit(t.style.total_row == Some(true))),
                ("totalsRowCount", bit(t.style.total_row == Some(true))),
            ],
        );
        let data = t.style.filter_range(t.range);
        if let Some(f) = sheet.objects.filter.as_ref().filter(|f| f.range == data) {
            filter_body(
                &mut drawing_xml,
                book,
                sheet,
                f,
                omitted,
                t.style.filter_button == Some(false),
            );
        } else if t.has_header && t.style.filter_button != Some(false) {
            drawing_xml.empty("autoFilter", &[("ref", &range_a1(data))]);
        }
        drawing_xml.open("tableColumns", &[("count", &t.columns.len().to_string())]);
        for index in 0..t.columns.len() {
            let input = if t.style.total_row == Some(true) {
                sheet.cells.get_input_cow(crate::CellRef {
                    row: t.range.end_row,
                    col: t.range.start_col + index as u32,
                })
            } else {
                t.style
                    .saved_totals
                    .as_ref()
                    .and_then(|v| v.get(index))
                    .map(|s| std::borrow::Cow::Borrowed(s.as_str()))
            };
            crate::xlsx::table_totals::write(
                &mut drawing_xml,
                &t,
                index,
                input.as_deref().unwrap_or(""),
            );
        }
        drawing_xml.close("tableColumns");
        write_style(&mut drawing_xml, &t);
        drawing_xml.close("table");
        package.sheet_part(&format!("xl/{filename}"), "table", &drawing_xml.finish());
    }
    xml.close("tableParts");
    Ok(())
}
fn write_style(xml: &mut Writer, t: &crate::TableView) {
    let mut a = vec![
        (
            "showFirstColumn",
            bit(t.style.show_first_column.unwrap_or(false)).into(),
        ),
        (
            "showLastColumn",
            bit(t.style.show_last_column.unwrap_or(false)).into(),
        ),
        (
            "showRowStripes",
            bit(t.style.show_row_stripes.unwrap_or(true)).into(),
        ),
        (
            "showColumnStripes",
            bit(t.style.show_column_stripes.unwrap_or(false)).into(),
        ),
    ];
    if t.style.cleared == Some(true) {
        a.push(("name", String::new()));
    } else if let Some(style) = t.style.preset {
        let family = match style.family {
            TableStyleFamily::Light => "Light",
            TableStyleFamily::Medium => "Medium",
            TableStyleFamily::Dark => "Dark",
        };
        a.push(("name", format!("TableStyle{family}{}", style.index)));
    }
    xml.empty_attrs("tableStyleInfo", &a);
    if t.style.alt_title.is_some() || t.style.alt_text.is_some() {
        xml.open("extLst", &[]);
        xml.open(
            "ext",
            &[
                ("uri", "{504A1905-F514-4f6f-8877-14C23A59335A}"),
                ("xmlns:x14", crate::xlsx::table_totals::X14),
            ],
        );
        let mut attrs = Vec::new();
        if let Some(title) = &t.style.alt_title {
            attrs.push(("altText", title.as_str()));
        }
        if let Some(description) = &t.style.alt_text {
            attrs.push(("altTextSummary", description.as_str()));
        }
        xml.empty("x14:table", &attrs);
        xml.close("ext");
        xml.close("extLst");
    }
}

pub(super) fn notes(
    xml: &mut Writer,
    sheet: &Sheet,
    index: usize,
    package: &mut Package,
    rels: &mut Relations,
) {
    if sheet.objects.notes.is_empty() {
        return;
    }
    let shapes = format!("drawings/vmlDrawing{}.vml", index + 1);
    let rid = rels.add("vmlDrawing", format!("../{shapes}"), false);
    xml.empty("legacyDrawing", &[("r:id", &rid)]);
    package.add(
        &format!("xl/{shapes}"),
        "application/vnd.openxmlformats-officedocument.vmlDrawing",
        &note_shapes(sheet),
    );
    let filename = format!("comments{}.xml", index + 1);
    rels.add("comments", format!("../{filename}"), false);
    let mut drawing_xml = Writer::new();
    drawing_xml.open("comments", &[("xmlns", NS)]);
    let author = |note: &crate::home::NoteContent| {
        note.author
            .as_deref()
            .unwrap_or(crate::home::DEFAULT_NOTE_AUTHOR)
            .to_owned()
    };
    let authors: std::collections::BTreeMap<_, _> = sheet
        .objects
        .notes
        .values()
        .map(author)
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .zip(0..)
        .collect();
    drawing_xml.open("authors", &[]);
    for name in authors.keys() {
        drawing_xml.leaf("author", &[], name);
    }
    drawing_xml.close("authors");
    drawing_xml.open("commentList", &[]);
    for (at, note) in &sheet.objects.notes {
        drawing_xml.open(
            "comment",
            &[
                ("ref", &at.to_a1()),
                ("authorId", &authors[&author(note)].to_string()),
            ],
        );
        drawing_xml.open("text", &[]);
        drawing_xml.leaf("t", &[("xml:space", "preserve")], &note.text);
        drawing_xml.close("text");
        drawing_xml.close("comment");
    }
    drawing_xml.close("commentList");
    drawing_xml.close("comments");
    package.sheet_part(&format!("xl/{filename}"), "comments", &drawing_xml.finish());
}

fn note_shapes(sheet: &Sheet) -> Vec<u8> {
    let mut vml = Writer::new();
    vml.open(
        "xml",
        &[
            ("xmlns:v", "urn:schemas-microsoft-com:vml"),
            ("xmlns:o", "urn:schemas-microsoft-com:office:office"),
            ("xmlns:x", "urn:schemas-microsoft-com:office:excel"),
        ],
    );
    vml.open(
        "v:shapetype",
        &[
            ("id", "_x0000_t202"),
            ("coordsize", "21600,21600"),
            ("o:spt", "202"),
            ("path", "m,l,21600r21600,l21600,xe"),
        ],
    );
    vml.empty("v:stroke", &[("joinstyle", "miter")]);
    vml.empty(
        "v:path",
        &[("gradientshapeok", "t"), ("o:connecttype", "rect")],
    );
    vml.close("v:shapetype");
    for (i, at) in sheet.objects.notes.keys().enumerate() {
        vml.open(
            "v:shape",
            &[
                ("id", &format!("_x0000_s{}", 1025 + i)),
                ("type", "#_x0000_t202"),
                (
                    "style",
                    "position:absolute;width:108pt;height:60pt;visibility:hidden",
                ),
                ("fillcolor", "#ffffe1"),
                ("o:insetmode", "auto"),
            ],
        );
        vml.empty("v:fill", &[("color2", "#ffffe1")]);
        vml.empty(
            "v:shadow",
            &[("on", "t"), ("color", "black"), ("obscured", "t")],
        );
        vml.empty("v:path", &[("o:connecttype", "none")]);
        vml.open("v:textbox", &[("style", "mso-direction-alt:auto")]);
        vml.empty("div", &[("style", "text-align:left")]);
        vml.close("v:textbox");
        vml.open("x:ClientData", &[("ObjectType", "Note")]);
        vml.empty("x:MoveWithCells", &[]);
        vml.empty("x:SizeWithCells", &[]);
        vml.leaf("x:Row", &[], &at.row.to_string());
        vml.leaf("x:Column", &[], &at.col.to_string());
        vml.close("x:ClientData");
        vml.close("v:shape");
    }
    vml.close("xml");
    vml.finish()
}
