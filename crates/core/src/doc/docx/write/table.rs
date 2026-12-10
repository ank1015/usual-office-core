//! The Word grid explicitly includes a cell for each vertical continuation.
use super::{
    BTreeSet, Doc, DocBlock, DocTableStyle, Stories, color_value, jc, paragraph_element, toggle,
    twips, xml,
};
use crate::doc::docx::names::TABLE_STYLES;
use crate::{BorderStyle, DocCell, DocTable, VerticalAlign};

pub(super) fn write<'a>(x: &mut xml::Writer, t: &'a DocTable, stories: &mut Stories<'a>) {
    let Some(revision) = &t.revision else {
        grid(x, t, stories, None);
        return;
    };
    // Word can resolve a grid replacement using ordinary tracked table rows.
    // The two legal grids may have different widths, spans, or numbers of columns.
    if let Some(old) = &revision.original {
        if !revision.deleted {
            let anchors = std::mem::take(&mut stories.anchors);
            grid(x, old, stories, Some((revision, "before")));
            stories.anchors = anchors;
        }
    } else if revision.deleted {
        return;
    }
    grid(
        x,
        t,
        stories,
        Some((
            revision,
            if revision.deleted {
                "deleted"
            } else {
                "inserted"
            },
        )),
    );
}

fn grid<'a>(
    x: &mut xml::Writer,
    t: &'a DocTable,
    stories: &mut Stories<'a>,
    change: Option<(&crate::TableRevision, &str)>,
) {
    if let Some((revision, side)) = change {
        let keys = serde_json::to_string(&t.content_ids().collect::<Vec<_>>()).expect("table IDs");
        let bands = (side == "before")
            .then(|| super::super::bands::encode(&revision.bands))
            .flatten();
        let mut attrs = vec![
            ("uo:side", side),
            ("uo:keys", keys.as_str()),
            ("uo:description", revision.description.as_str()),
        ];
        if let Some(bands) = &bands {
            attrs.push(("uo:bands", bands));
        }
        x.open("w:tbl", &attrs);
    } else {
        x.open("w:tbl", &[]);
    }
    properties(x, t);
    x.open("w:tblGrid", &[]);
    for w in &t.columns {
        x.empty("w:gridCol", &[("w:w", &twips(*w))]);
    }
    x.close("w:tblGrid");
    let mut active = vec![None::<(usize, &DocCell)>; t.columns.len()];
    for (i, row) in t.rows.iter().enumerate() {
        x.open("w:tr", &[]);
        if change.is_some() || row.height.is_some() || row.header.is_some() {
            x.open("w:trPr", &[]);
            if let Some(h) = row.height {
                let height = twips(h);
                let mut attrs = vec![("w:val", height.as_str())];
                if row.exact_height == Some(true) {
                    attrs.push(("w:hRule", "exact"));
                }
                x.empty("w:trHeight", &attrs);
            }
            toggle(x, "w:tblHeader", row.header);
            if let Some((revision, side)) = change {
                stories.revision(
                    x,
                    if side == "inserted" { "w:ins" } else { "w:del" },
                    &revision.mark,
                    true,
                );
            }
            x.close("w:trPr");
        }
        let mut cells = row.cells.iter();
        let mut c = 0;
        while c < t.columns.len() {
            let (cell, continued) = if let Some((_, cell)) = active[c].filter(|(end, _)| *end > i) {
                (cell, true)
            } else {
                let cell = cells.next().expect("validated table covers its grid");
                active[c] = Some((i + cell.row_span.unwrap_or(1), cell));
                (cell, false)
            };
            let span = cell.span.unwrap_or(1);
            x.open("w:tc", &[]);
            x.open("w:tcPr", &[]);
            x.empty(
                "w:tcW",
                &[
                    ("w:w", &twips(t.columns[c..c + span].iter().sum())),
                    ("w:type", "dxa"),
                ],
            );
            if let Some(n) = cell.span {
                x.empty("w:gridSpan", &[("w:val", &n.to_string())]);
            }
            if continued {
                x.empty("w:vMerge", &[]);
            } else if cell.row_span.unwrap_or(1) > 1 {
                x.empty("w:vMerge", &[("w:val", "restart")]);
            }
            cell_properties(x, cell);
            x.close("w:tcPr");
            if continued {
                x.empty("w:p", &[]);
            } else {
                for p in &cell.paragraphs {
                    for nested in cell.tables_before.get(&p.id).into_iter().flatten() {
                        write(x, nested, stories);
                    }
                    paragraph_element(x, p, stories, None);
                }
            }
            x.close("w:tc");
            c += span;
        }
        x.close("w:tr");
    }
    x.close("w:tbl");
}

fn properties(x: &mut xml::Writer, t: &DocTable) {
    x.open("w:tblPr", &[]);
    if let Some(id) = t.word_style.as_ref().map(|s| s.id.as_str()).or_else(|| {
        TABLE_STYLES
            .iter()
            .find(|(n, _)| Some(*n) == t.style.as_deref())
            .map(|(_, id)| *id)
    }) {
        x.empty("w:tblStyle", &[("w:val", id)]);
    }
    x.empty(
        "w:tblW",
        &[("w:w", &twips(t.columns.iter().sum())), ("w:type", "dxa")],
    );
    if let Some(align) = t.align {
        x.empty("w:jc", &[("w:val", jc(align))]);
    }
    if let Some(indent) = t.indent {
        x.empty("w:tblInd", &[("w:w", &twips(indent)), ("w:type", "dxa")]);
    }
    x.empty(
        "w:tblLayout",
        &[(
            "w:type",
            if t.auto_fit == Some(true) {
                "autofit"
            } else {
                "fixed"
            },
        )],
    );
    if let Some(m) = t.margins {
        x.open("w:tblCellMar", &[]);
        for (tag, w) in [
            ("w:top", m.top),
            ("w:bottom", m.bottom),
            ("w:left", m.left),
            ("w:right", m.right),
        ] {
            x.empty(tag, &[("w:w", &twips(w)), ("w:type", "dxa")]);
        }
        x.close("w:tblCellMar");
    }
    x.empty(
        "w:tblLook",
        &[("w:val", &format!("{:04X}", t.look.unwrap_or(0x420)))],
    );
    if let Some(title) = &t.title {
        x.empty("w:tblCaption", &[("w:val", title)]);
    }
    if let Some(desc) = &t.description {
        x.empty("w:tblDescription", &[("w:val", desc)]);
    }
    x.close("w:tblPr");
}

fn shading(x: &mut xml::Writer, color: &str) {
    x.empty(
        "w:shd",
        &[("w:val", "clear"), ("w:fill", color_value(color))],
    );
}
fn cell_properties(x: &mut xml::Writer, c: &DocCell) {
    if let Some(b) = &c.borders {
        x.open("w:tcBorders", &[]);
        for (tag, edge) in [
            ("w:top", b.horizontal.iter().find(|e| e.row == 0)),
            ("w:left", b.vertical.iter().find(|e| e.col == 0)),
            ("w:bottom", b.horizontal.iter().find(|e| e.row > 0)),
            ("w:right", b.vertical.iter().find(|e| e.col > 0)),
        ] {
            if let Some(e) = edge {
                let (style, sz) = match e.border.style {
                    BorderStyle::Hairline => ("single", "2"),
                    BorderStyle::Solid => ("single", "4"),
                    BorderStyle::SolidMedium => ("single", "12"),
                    BorderStyle::SolidThick => ("single", "24"),
                    BorderStyle::Dashed => ("dashed", "4"),
                    BorderStyle::MediumDashed => ("dashed", "12"),
                    BorderStyle::Dotted => ("dotted", "4"),
                    BorderStyle::Double => ("double", "8"),
                    BorderStyle::DashDot | BorderStyle::SlantDashDot => ("dotDash", "4"),
                    BorderStyle::MediumDashDot => ("dotDash", "12"),
                    BorderStyle::DashDotDot => ("dotDotDash", "4"),
                    BorderStyle::MediumDashDotDot => ("dotDotDash", "12"),
                };
                x.empty(
                    tag,
                    &[
                        ("w:val", style),
                        (
                            "w:sz",
                            &e.border
                                .weight
                                .map_or_else(|| sz.to_owned(), |w| w.to_string()),
                        ),
                        ("w:color", color_value(&e.border.color)),
                    ],
                );
            }
        }
        x.close("w:tcBorders");
    }
    if let Some(color) = &c.shading {
        shading(x, color);
    }
    if let Some(v) = c.v_align {
        x.empty(
            "w:vAlign",
            &[(
                "w:val",
                match v {
                    VerticalAlign::Top => "top",
                    VerticalAlign::Middle => "center",
                    VerticalAlign::Bottom => "bottom",
                },
            )],
        );
    }
}

pub(super) fn styles(x: &mut xml::Writer, doc: &Doc, styles: &[DocTableStyle]) {
    let tables = doc
        .blocks
        .iter()
        .filter_map(|b| match b {
            DocBlock::Table(t) => Some(t.as_ref()),
            _ => None,
        })
        .flat_map(DocTable::descendants);
    let mut imported = BTreeSet::new();
    let mut used = BTreeSet::new();
    for b in &doc.blocks {
        if let DocBlock::Linked(l) = b {
            used.insert(l.style.as_deref().unwrap_or("Table Grid"));
        }
    }
    for table in tables {
        let Some(style) = &table.word_style else {
            used.insert(table.style.as_deref().unwrap_or("Table Grid"));
            continue;
        };
        for definition in &style.definitions {
            if let Ok(el) = xml::parse(definition.as_bytes())
                && el.is(super::W, "style")
                && el.attr(super::W, "type") == Some("table")
                && let Some(id) = el.attr(super::W, "styleId")
                && imported.insert(id.to_owned())
            {
                super::super::write_style_element(x, &el, false);
            }
        }
    }
    for s in styles.iter().filter(|s| used.contains(s.name.as_str())) {
        let Some((_, id)) = TABLE_STYLES.iter().find(|(n, _)| *n == s.name) else {
            continue;
        };
        if imported.contains(*id) {
            continue;
        }
        let mut attr = vec![("w:type", "table"), ("w:styleId", *id)];
        if *id == "TableGrid" {
            attr.push(("w:default", "1"));
        }
        x.open("w:style", &attr);
        x.empty("w:name", &[("w:val", &s.name)]);
        x.open("w:pPr", &[]);
        x.empty(
            "w:spacing",
            &[("w:after", "0"), ("w:line", "240"), ("w:lineRule", "auto")],
        );
        x.close("w:pPr");
        if let Some(color) = &s.border_color {
            x.open("w:tblPr", &[]);
            x.open("w:tblBorders", &[]);
            for tag in [
                "w:top",
                "w:left",
                "w:bottom",
                "w:right",
                "w:insideH",
                "w:insideV",
            ] {
                x.empty(
                    tag,
                    &[
                        ("w:val", "single"),
                        ("w:sz", "4"),
                        ("w:color", color_value(color)),
                    ],
                );
            }
            x.close("w:tblBorders");
            x.close("w:tblPr");
        }
        for (kind, fill, color) in [
            ("firstRow", &s.header_fill, s.header_color.as_deref()),
            ("band1Horz", &s.band_fill, None),
            ("band1Vert", &s.band_fill, None),
            ("lastRow", &s.header_fill, s.header_color.as_deref()),
            ("firstCol", &s.header_fill, s.header_color.as_deref()),
            ("lastCol", &s.header_fill, s.header_color.as_deref()),
        ] {
            if let Some(fill) = fill {
                x.open("w:tblStylePr", &[("w:type", kind)]);
                if let Some(color) = color {
                    x.open("w:rPr", &[]);
                    x.empty("w:color", &[("w:val", color_value(color))]);
                    x.close("w:rPr");
                }
                x.open("w:tcPr", &[]);
                shading(x, fill);
                x.close("w:tcPr");
                x.close("w:tblStylePr");
            }
        }
        x.close("w:style");
    }
}
