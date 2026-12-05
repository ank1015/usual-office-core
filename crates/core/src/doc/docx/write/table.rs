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
    let mut active = vec![None::<(usize, &DocCell)>; t.columns.len()];
    for (i, row) in t.rows.iter().enumerate() {
        x.open("w:tr", &[]);
        if change.is_some() || row.height.is_some() || row.header.is_some() {
            x.open("w:trPr", &[]);
            if let Some(h) = row.height {
                x.empty("w:trHeight", &[("w:val", &twips(h))]);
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
    if let Some(style) = &t.style
        && let Some((_, id)) = TABLE_STYLES.iter().find(|(n, _)| *n == style)
    {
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
    x.empty("w:tblLayout", &[("w:type", "fixed")]);
    x.empty(
        "w:tblLook",
        &[
            (
                "w:firstRow",
                if t.rows[0].header == Some(true) {
                    "1"
                } else {
                    "0"
                },
            ),
            ("w:noHBand", "0"),
            ("w:noVBand", "1"),
        ],
    );
    x.close("w:tblPr");
    x.open("w:tblGrid", &[]);
    for w in &t.columns {
        x.empty("w:gridCol", &[("w:w", &twips(*w))]);
    }
    x.close("w:tblGrid");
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
                    BorderStyle::Solid => ("single", "4"),
                    BorderStyle::SolidMedium => ("single", "12"),
                    BorderStyle::SolidThick => ("single", "24"),
                    BorderStyle::Dashed => ("dashed", "4"),
                    BorderStyle::Dotted => ("dotted", "4"),
                    BorderStyle::Double => ("double", "8"),
                };
                x.empty(
                    tag,
                    &[
                        ("w:val", style),
                        ("w:sz", sz),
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
    let used: BTreeSet<_> = doc
        .blocks
        .iter()
        .filter_map(|b| match b {
            DocBlock::Table(t) => Some(t.style.as_deref().unwrap_or("Table Grid")),
            _ => None,
        })
        .collect();
    for s in styles.iter().filter(|s| used.contains(s.name.as_str())) {
        let Some((_, id)) = TABLE_STYLES.iter().find(|(n, _)| *n == s.name) else {
            continue;
        };
        let mut attr = vec![("w:type", "table"), ("w:styleId", *id)];
        if *id == "TableGrid" {
            attr.push(("w:default", "1"));
        }
        x.open("w:style", &attr);
        x.empty("w:name", &[("w:val", &s.name)]);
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
