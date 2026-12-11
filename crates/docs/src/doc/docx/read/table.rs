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
    let (style, word_style) = table_style(reader, prop(pr, "tblStyle").and_then(val));
    let look = prop(pr, "tblLook").map(|el| {
        let mut flags = val(el)
            .and_then(|s| u16::from_str_radix(s, 16).ok())
            .unwrap_or(0);
        for (name, bit) in [
            ("firstRow", 32),
            ("lastRow", 64),
            ("firstColumn", 128),
            ("lastColumn", 256),
            ("noHBand", 512),
            ("noVBand", 1024),
        ] {
            if let Some(value) = el.attr(W, name) {
                if matches!(value, "1" | "true" | "on") {
                    flags |= bit;
                } else {
                    flags &= !bit;
                }
            }
        }
        flags
    });
    let mut t = DocTable {
        revision: None,
        word_style,
        look,
        title: prop(pr, "tblCaption").and_then(val).map(str::to_owned),
        description: prop(pr, "tblDescription").and_then(val).map(str::to_owned),
        margins: prop(pr, "tblCellMar").map(|m| {
            let side = |name, default| {
                prop(Some(m), name)
                    .and_then(|el| number(el, "w"))
                    .map_or(default, |n| from_units(n, TWIPS))
            };
            crate::DocMargins {
                top: side("top", 0.),
                bottom: side("bottom", 0.),
                left: side("left", 5.4),
                right: side("right", 5.4),
            }
        }),
        auto_fit: prop(pr, "tblLayout")
            .and_then(|el| el.attr(W, "type"))
            .filter(|s| *s == "autofit")
            .map(|_| true),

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
            exact_height: prop(pr, "trHeight")
                .filter(|p| p.attr(W, "hRule") == Some("exact"))
                .map(|_| true),
            height: prop(pr, "trHeight")
                .and_then(|p| number(p, "val"))
                .filter(|n| *n >= 0.)
                .map(|n| from_units(n, TWIPS)),
            cells: vec![],
        };
        for cell in row.cells {
            r.cells.push(read_cell(reader, &cell));
        }
        t.rows.push(r);
    }
    Some(t)
}

fn revision(xml: &Element, table: &DocTable) -> Option<crate::TableRevision> {
    let mut marks = children(xml, "tr").map(|row| {
        let pr = row.child(W, "trPr")?;
        let node = pr.child(W, "ins").or_else(|| pr.child(W, "del"))?;
        Some((node.is(W, "del"), super::review::suggestion(node)?))
    });
    let (deleted, mark) = marks.next()??;
    if !marks.all(|other| {
        other.is_some_and(|(del, m)| {
            del == deleted && m.author == mark.author && m.time.to_bits() == mark.time.to_bits()
        })
    }) {
        return None;
    }
    Some(crate::TableRevision {
        mark: *mark,
        description: xml
            .attr(super::review::UO, "description")
            .unwrap_or(if deleted {
                "Deleted table"
            } else {
                "Inserted table"
            })
            .into(),
        original: deleted.then(|| table.clone()),
        deleted,
        accompanying: Vec::new(),
        bands: Vec::new(),
    })
}

pub(super) fn reviewed(
    reader: &mut Reader,
    xml: &Element,
    following: Option<&Element>,
) -> Option<(DocTable, bool)> {
    let mut first = read(reader, xml)?;
    let Some(mut change) = revision(xml, &first) else {
        return Some((first, false));
    };
    if xml.attr(super::review::UO, "side") == Some("before")
        && let Some(next) = following
            .filter(|e| e.is(W, "tbl") && e.attr(super::review::UO, "side") == Some("inserted"))
        && let Some(keys) = table_keys(xml)
        && let Some(next_keys) = table_keys(next)
        && keys.first() == next_keys.first()
        && let Some(mut current) = read(reader, next)
    {
        let mapping: HashMap<_, _> = next_keys.iter().zip(current.content_ids()).collect();
        let names = first
            .content_ids()
            .zip(&keys)
            .filter_map(|(id, key)| mapping.get(key).map(|new| (id.clone(), (*new).clone())))
            .collect();
        first.rename_ids(&names);
        first.id.clone_from(&current.id);
        if let Some(raw) = xml.attr(super::review::UO, "bands") {
            let ids = keys
                .iter()
                .zip(first.content_ids())
                .chain(next_keys.iter().zip(current.content_ids()))
                .map(|(key, id)| (key.as_str(), id.as_str()))
                .collect();
            change.bands =
                super::super::bands::decode(raw, &first, &current, &ids).unwrap_or_default();
        }
        change.original = Some(first);
        change.deleted = false;
        current.revision = Some(Box::new(change));
        return Some((current, true));
    }
    first.revision = Some(Box::new(change));
    Some((first, false))
}

fn table_keys(xml: &Element) -> Option<Vec<String>> {
    serde_json::from_str(xml.attr(super::review::UO, "keys")?).ok()
}

fn table_style(
    reader: &Reader,
    id: Option<&str>,
) -> (Option<String>, Option<crate::doc::WordTableStyle>) {
    let style = id.and_then(|id| {
        let name = reader.styles.table_names.get(id).map_or(id, String::as_str);
        TABLE_STYLES
            .iter()
            .find(|(n, word)| id.eq_ignore_ascii_case(word) || name.eq_ignore_ascii_case(n))
            .map(|(name, _)| (*name).to_owned())
    });
    let word_style = id.and_then(|id| {
        let mut result = reader.styles.table_formats.get(id)?.clone();
        let mut seen = std::collections::BTreeSet::from([id]);
        let mut next = id;
        while let Some(base) = reader.styles.table_parents.get(next).map(String::as_str) {
            if !seen.insert(base) {
                break;
            }
            let Some(parent) = reader.styles.table_formats.get(base) else {
                break;
            };
            result
                .definitions
                .extend(parent.definitions.iter().cloned());
            for (key, properties) in &parent.conditions {
                result
                    .conditions
                    .entry(key.clone())
                    .or_insert_with(|| properties.clone());
            }
            next = base;
        }
        Some(result)
    });
    let word_style = word_style.or_else(|| {
        id.filter(|_| style.is_none())
            .map(|id| crate::doc::WordTableStyle {
                id: id.to_owned(),
                ..crate::doc::WordTableStyle::default()
            })
    });
    let style = style.or_else(|| {
        id.filter(|_| word_style.is_some()).map(|id| {
            reader
                .styles
                .table_names
                .get(id)
                .cloned()
                .unwrap_or_else(|| id.to_owned())
        })
    });
    (style, word_style)
}

fn read_cell(reader: &mut Reader, cell: &Cell<'_>) -> DocCell {
    let pr = cell.xml.child(W, "tcPr");
    reader.fields.clear();
    let mut blocks = Vec::new();
    let previous = std::mem::replace(&mut reader.in_cell, true);
    reader.body(cell.xml, &mut blocks);
    reader.in_cell = previous;
    blocks.extend(
        reader
            .take_paragraphs()
            .into_iter()
            .map(super::DocBlock::Paragraph),
    );
    if !matches!(blocks.last(), Some(super::DocBlock::Paragraph(_))) {
        blocks.push(super::DocBlock::Paragraph(super::Paragraph::new(
            reader.paragraph_id(),
            "Normal".into(),
        )));
    }
    let mut paragraphs = Vec::new();
    let mut tables_before = std::collections::BTreeMap::new();
    let mut pending = Vec::new();
    for block in blocks {
        match block {
            super::DocBlock::Table(table) => pending.push(*table),
            super::DocBlock::Paragraph(p) => {
                if !pending.is_empty() {
                    tables_before.insert(p.id.clone(), std::mem::take(&mut pending));
                }
                paragraphs.push(p);
            }
            super::DocBlock::Toc(_) | super::DocBlock::Linked(_) => (),
        }
    }
    DocCell {
        id: reader.id("cell"),
        paragraphs,
        tables_before,
        text_format: None,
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
    }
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
            weight: e.attr(W, "sz").and_then(|s| s.parse().ok()),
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

pub(super) fn style(el: &Element, id: &str) -> crate::doc::WordTableStyle {
    let mut conditions = std::collections::BTreeMap::new();
    for (key, properties) in std::iter::once(("wholeTable", el))
        .chain(children(el, "tblStylePr").filter_map(|p| p.attr(W, "type").map(|key| (key, p))))
    {
        let tc = properties.child(W, "tcPr");
        let run = properties.child(W, "rPr");
        let condition = crate::doc::TableCondition {
            fill: prop(tc, "shd")
                .and_then(|s| s.attr(W, "fill"))
                .and_then(hex),
            color: prop(run, "color").and_then(val).and_then(hex),
            bold: prop(run, "b").map(on),
            borders: prop(tc, "tcBorders")
                .or_else(|| prop(properties.child(W, "tblPr"), "tblBorders"))
                .map(borders),
        };
        if condition != crate::doc::TableCondition::default() {
            conditions.insert(key.to_owned(), condition);
        }
    }
    let mut out = super::xml::Writer::new();
    super::super::write_style_element(&mut out, el, true);
    crate::doc::WordTableStyle {
        definitions: vec![String::from_utf8(out.finish()).expect("XML writer emits UTF-8")],
        id: id.to_owned(),
        conditions,
    }
}
