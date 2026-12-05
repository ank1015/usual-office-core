//! Check the grid before importing its paragraphs. An unrepresentable grid keeps its text.
use super::{
    Element, HashMap, ParagraphAlign, Reader, TABLE_STYLES, TWIPS, W, from_units, hex, integer,
    number, on, val,
};
use crate::{
    Border, BorderEdge, BorderLines, BorderStyle, DocCell, DocRow, DocTable, VerticalAlign,
};

fn children<'a>(parent: &'a Element, name: &'a str) -> impl Iterator<Item = &'a Element> {
    parent.elements().filter(move |e| e.is(W, name))
}
fn prop<'a>(props: Option<&'a Element>, name: &str) -> Option<&'a Element> {
    props?.child(W, name)
}
fn width(e: &Element) -> Option<f64> {
    number(e, "w")
        .filter(|n| *n > 0.)
        .map(|n| from_units(n, TWIPS))
}
fn grid_span(tc: &Element) -> Option<usize> {
    prop(tc.child(W, "tcPr"), "gridSpan").map_or(Some(1), |e| {
        val(e)?.parse::<usize>().ok().filter(|n| *n > 0)
    })
}
struct Cell<'a> {
    xml: &'a Element,
    span: usize,
    rows: usize,
}
struct Row<'a> {
    xml: &'a Element,
    cells: Vec<Cell<'a>>,
}
fn grid(tbl: &Element) -> Option<(Vec<f64>, Vec<Row<'_>>)> {
    let mut columns: Vec<_> = tbl
        .child(W, "tblGrid")
        .into_iter()
        .flat_map(|g| children(g, "gridCol"))
        .map(|e| width(e).unwrap_or(72.))
        .collect();
    if columns.is_empty() {
        for cell in children(children(tbl, "tr").next()?, "tc") {
            let span = grid_span(cell)?;
            // Word permits at most 63 columns. A missing grid must not allocate from an unchecked span.
            if columns.len().checked_add(span)? > 63 {
                return None;
            }
            let w = prop(cell.child(W, "tcPr"), "tcW")
                .and_then(width)
                .map_or(72., |w| w / f64::from(u32::try_from(span).unwrap_or(1)));
            columns.extend(std::iter::repeat_n(w, span));
        }
    }
    if columns.is_empty() {
        return None;
    }
    let mut rows: Vec<Row> = Vec::new();
    let mut active = HashMap::<usize, (usize, usize)>::new();
    for tr in children(tbl, "tr") {
        let mut row = Row {
            xml: tr,
            cells: Vec::new(),
        };
        let mut col = 0usize;
        let mut next = HashMap::new();
        for tc in children(tr, "tc") {
            let span = grid_span(tc)?;
            let right = col.checked_add(span)?;
            if right > columns.len() {
                return None;
            }
            let merge = prop(tc.child(W, "tcPr"), "vMerge");
            if merge.is_some_and(|m| val(m) != Some("restart")) {
                let &(r, c) = active.get(&col)?;
                let anchor = &mut rows[r].cells[c];
                if anchor.span != span {
                    return None;
                }
                anchor.rows += 1;
                next.insert(col, (r, c));
            } else {
                if merge.is_some() {
                    next.insert(col, (rows.len(), row.cells.len()));
                }
                row.cells.push(Cell {
                    xml: tc,
                    span,
                    rows: 1,
                });
            }
            col = right;
        }
        if col != columns.len() {
            return None;
        }
        rows.push(row);
        active = next;
    }
    (!rows.is_empty()).then_some((columns, rows))
}

pub(super) fn read(reader: &mut Reader, tbl: &Element) -> Option<DocTable> {
    let (columns, grid) = grid(tbl)?;
    let pr = tbl.child(W, "tblPr");
    let id = prop(pr, "tblStyle").and_then(val);
    let style = id.and_then(|id| {
        let name = reader.styles.table_names.get(id).map_or(id, String::as_str);
        TABLE_STYLES
            .iter()
            .find(|(n, word)| id.eq_ignore_ascii_case(word) || name.eq_ignore_ascii_case(n))
            .map(|(name, _)| (*name).to_owned())
    });
    let mut t = DocTable {
        id: reader.id("table"),
        columns,
        rows: vec![],
        style,
        align: prop(pr, "jc").and_then(val).and_then(|v| match v {
            "left" | "start" => Some(ParagraphAlign::Left),
            "right" | "end" => Some(ParagraphAlign::Right),
            "center" => Some(ParagraphAlign::Center),
            _ => None,
        }),
        indent: prop(pr, "tblInd")
            .and_then(|p| number(p, "w"))
            .map(|n| from_units(n, TWIPS)),
    };
    for row in grid {
        let pr = row.xml.child(W, "trPr");
        let mut r = DocRow {
            id: reader.id("row"),
            header: prop(pr, "tblHeader").map(on),
            height: prop(pr, "trHeight")
                .and_then(|p| number(p, "val"))
                .filter(|n| *n >= 0.)
                .map(|n| from_units(n, TWIPS)),
            cells: vec![],
        };
        for cell in row.cells {
            let pr = cell.xml.child(W, "tcPr");
            r.cells.push(DocCell {
                id: reader.id("cell"),
                paragraphs: reader.paragraph_list(cell.xml),
                span: prop(pr, "gridSpan").map(|_| cell.span),
                row_span: (cell.rows > 1).then_some(cell.rows),
                shading: prop(pr, "shd")
                    .and_then(|s| s.attr(W, "fill"))
                    .and_then(hex),
                borders: prop(pr, "tcBorders").map(borders),
                v_align: prop(pr, "vAlign").and_then(val).and_then(|v| match v {
                    "top" => Some(VerticalAlign::Top),
                    "center" => Some(VerticalAlign::Middle),
                    "bottom" => Some(VerticalAlign::Bottom),
                    _ => None,
                }),
            });
        }
        t.rows.push(r);
    }
    Some(t)
}

fn borders(pr: &Element) -> BorderLines {
    let mut lines = BorderLines {
        horizontal: vec![],
        vertical: vec![],
    };
    for e in pr.elements().filter(|e| e.ns == W) {
        let style = match val(e) {
            Some("single") => match integer(e, "sz").unwrap_or(4) {
                0..=8 => BorderStyle::Solid,
                9..=18 => BorderStyle::SolidMedium,
                _ => BorderStyle::SolidThick,
            },
            Some("double") => BorderStyle::Double,
            Some("dotted") => BorderStyle::Dotted,
            Some("dashed") => BorderStyle::Dashed,
            _ => continue,
        };
        let border = Border {
            style,
            color: e
                .attr(W, "color")
                .and_then(hex)
                .unwrap_or_else(|| "#000000".into()),
        };
        match e.name.as_str() {
            "top" | "bottom" => lines.horizontal.push(BorderEdge {
                row: u32::from(e.name == "bottom"),
                col: 0,
                border,
            }),
            "left" | "start" | "right" | "end" => lines.vertical.push(BorderEdge {
                row: 0,
                col: u32::from(matches!(e.name.as_str(), "right" | "end")),
                border,
            }),
            _ => {}
        }
    }
    lines
}
