use super::{Catalog, Package, Relations, Xml, bit, drawing, objects, print, rules, styles::argb};
use crate::{
    BorderPatch, CellRef, Change, Error, Range, Value, Workbook,
    formula::Place,
    objects::value_text,
    range_a1,
    sheet::Sheet,
    xlsx::{NS, Omissions, styles::Style},
};
use std::collections::BTreeSet;
use usual_ooxml::xml::{REL, Writer};

fn style(s: &Sheet, at: CellRef) -> Style {
    let edge = |b: Option<&crate::Border>| b.cloned().map_or(Change::Keep, Change::Set);
    Style {
        format: s.formats.get(at).cloned().unwrap_or_default(),
        borders: BorderPatch {
            top: edge(s.horizontal.get(at)),
            left: edge(s.vertical.get(at)),
            bottom: edge(s.horizontal.get(CellRef {
                row: at.row + 1,
                ..at
            })),
            right: edge(s.vertical.get(CellRef {
                col: at.col + 1,
                ..at
            })),
            ..BorderPatch::default()
        },
    }
}

pub(super) fn sheet(
    book: &Workbook,
    i: usize,
    p: &mut Package,
    rels: &mut Relations,
    catalog: &mut Catalog,
    omitted: &mut Omissions,
) -> Result<Vec<u8>, Error> {
    let s = &book.sheets[i];
    let mut w = Writer::new();
    w.open("worksheet", &[("xmlns", NS), ("xmlns:r", REL)]);
    w.open("sheetPr", &[]);
    if let Some(color) = &s.color {
        w.empty("tabColor", &[("rgb", &argb(color))]);
    }
    if print::fit(s.page_layout.setup.scale).is_some() {
        w.empty("pageSetUpPr", &[("fitToPage", "1")]);
    }
    w.close("sheetPr");
    w.open("sheetViews", &[]);
    w.open(
        "sheetView",
        &[
            ("workbookViewId", "0"),
            ("rightToLeft", bit(s.page_layout.right_to_left)),
            ("showGridLines", bit(s.view.gridlines)),
            ("zoomScale", &s.view.zoom.to_string()),
        ],
    );
    let (row, col) = (s.rows.frozen, s.columns.frozen);
    if row + col > 0 {
        w.empty(
            "pane",
            &[
                ("xSplit", &col.to_string()),
                ("ySplit", &row.to_string()),
                ("state", "frozen"),
                ("topLeftCell", &CellRef { row, col }.to_a1()),
                (
                    "activePane",
                    if row == 0 {
                        "topRight"
                    } else if col == 0 {
                        "bottomLeft"
                    } else {
                        "bottomRight"
                    },
                ),
            ],
        );
    }
    w.close("sheetView");
    w.close("sheetViews");
    w.empty("sheetFormatPr", &[("defaultRowHeight", "15")]);
    let layout = s.layout();
    let mut cells: BTreeSet<_> = s.cells.keys().copied().collect();
    cells.extend(book.formulas.spilled_cells(i).into_iter().map(|(at, _)| at));
    let mut columns = std::collections::BTreeMap::new();
    for dim in layout.columns {
        for c in dim.col..=dim.end.unwrap_or(dim.col) {
            columns.insert(c, (dim.width, dim.hidden.unwrap_or(false), None));
        }
    }
    for group in &s.outlines {
        if group.axis == crate::DataAxis::Columns {
            for col in group.start..=group.end {
                columns.entry(col).or_insert((None, false, None));
            }
        }
    }
    let mut row_styles = Vec::new();
    for r in &s.formats.0 {
        if r.range.start_row == 0 && r.range.end_row == crate::MAX_ROWS - 1 {
            let index = catalog.index(Style {
                format: r.value.clone(),
                ..Style::default()
            });
            for c in r.range.start_col..=r.range.end_col {
                columns.entry(c).or_insert((None, false, None)).2 = Some(index);
            }
        } else if r.range.start_col == 0 && r.range.end_col == crate::MAX_COLS - 1 {
            row_styles.push((
                r.range,
                catalog.index(Style {
                    format: r.value.clone(),
                    ..Style::default()
                }),
            ));
        } else {
            include(&mut cells, r.range)?;
        }
    }
    for lines in [&s.horizontal, &s.vertical] {
        for region in &lines.0 {
            let mut r = region.range;
            r.start_row = r.start_row.min(crate::MAX_ROWS - 1);
            r.end_row = r.end_row.min(crate::MAX_ROWS - 1);
            r.start_col = r.start_col.min(crate::MAX_COLS - 1);
            r.end_col = r.end_col.min(crate::MAX_COLS - 1);
            include(&mut cells, r)?;
        }
    }
    if !columns.is_empty() {
        w.open("cols", &[]);
        for (col, (width, hidden, style)) in columns {
            let n = (col + 1).to_string();
            let mut a = vec![("min", n.clone()), ("max", n)];
            let level = crate::xlsx::outline::level(s, crate::DataAxis::Columns, col);
            if level > 0 {
                a.push(("outlineLevel", level.to_string()));
            }
            if hidden {
                a.push(("hidden", "1".into()));
            }
            if let Some(v) = width {
                a.push(("width", (f64::from(v) / 7.).to_string()));
                a.push(("customWidth", "1".into()));
            }
            if let Some(v) = style {
                a.push(("style", v.to_string()));
            }
            w.empty_attrs("col", &a);
        }
        w.close("cols");
    }
    let mut rows: BTreeSet<u32> = cells.iter().map(|at| at.row).collect();
    for g in &s.outlines {
        if g.axis == crate::DataAxis::Rows {
            rows.extend(g.start..=g.end);
        }
    }
    for r in &layout.rows {
        rows.extend(r.row..=r.end.unwrap_or(r.row));
    }
    for (r, _) in &row_styles {
        rows.extend(r.start_row..=r.end_row);
    }
    w.open("sheetData", &[]);
    let mut cells = cells.into_iter().peekable();
    for row in rows {
        let mut a = vec![("r", (row + 1).to_string())];
        let level = crate::xlsx::outline::level(s, crate::DataAxis::Rows, row);
        if level > 0 {
            a.push(("outlineLevel", level.to_string()));
        }
        let pos = layout
            .rows
            .partition_point(|r| r.end.unwrap_or(r.row) < row);
        if let Some(r) = layout.rows.get(pos).filter(|r| r.row <= row) {
            if let Some(ht) = r.height {
                a.push(("ht", (f64::from(ht) * 0.75).to_string()));
                a.push(("customHeight", "1".into()));
            }
            if r.hidden == Some(true) {
                a.push(("hidden", "1".into()));
            }
        }
        if let Some((_, idx)) = row_styles
            .iter()
            .find(|(r, _)| (r.start_row..=r.end_row).contains(&row))
        {
            a.push(("s", idx.to_string()));
            a.push(("customFormat", "1".into()));
        }
        w.open_attrs("row", &a);
        while let Some(at) = cells.next_if(|at| at.row == row) {
            cell(&mut w, book, i, at, catalog);
        }
        w.close("row");
    }
    w.close("sheetData");
    objects::filter(&mut w, s, omitted);
    if !s.merges.is_empty() {
        w.open("mergeCells", &[("count", &s.merges.len().to_string())]);
        for r in &s.merges {
            w.empty("mergeCell", &[("ref", &range_a1(*r))]);
        }
        w.close("mergeCells");
    }
    rules::write(&mut w, book, s, catalog, omitted);
    objects::links(&mut w, s, rels);
    print::write(&mut w, s);
    drawing::write(&mut w, book, i, p, rels, omitted)?;
    super::comments::threads(s, i, p, rels);
    objects::notes(s, i, p, rels);
    objects::tables(&mut w, book, s, p, rels)?;
    w.close("worksheet");
    Ok(w.finish())
}
// A huge compact region can require billions of explicit c elements in SpreadsheetML.
fn include(cells: &mut BTreeSet<CellRef>, r: Range) -> Result<(), Error> {
    if u64::from(r.end_row - r.start_row + 1) * u64::from(r.end_col - r.start_col + 1) > 4_000_000 {
        return Err(Error::InvalidFile(
            "this formatted area is too large to expand into Excel cells".into(),
        ));
    }
    for row in r.start_row..=r.end_row {
        for col in r.start_col..=r.end_col {
            cells.insert(CellRef { row, col });
        }
    }
    Ok(())
}
fn cell(w: &mut Writer, book: &Workbook, i: usize, at: CellRef, catalog: &mut Catalog) {
    let s = &book.sheets[i];
    let id = catalog.index(style(s, at));
    let place = Place { sheet: i, at };
    let input = s.cells.get(&at);
    let value = input.map_or_else(
        || book.formulas.spilled(place).unwrap_or(Value::Empty),
        |v| book.formulas.value(place, v),
    );
    let formula = input.and_then(|v| v.strip_prefix('='));
    let kind = match value {
        Value::Bool(_) => "b",
        Value::Error(_) => "e",
        Value::Text(_) if formula.is_some() => "str",
        Value::Text(_) => "inlineStr",
        _ => "n",
    };
    w.open(
        "c",
        &[("r", &at.to_a1()), ("s", &id.to_string()), ("t", kind)],
    );
    if let Some(f) = formula {
        if let Some(end) = book.formulas.spill_last(place) {
            w.leaf(
                "f",
                &[
                    ("t", "array"),
                    ("ref", &format!("{}:{}", at.to_a1(), end.to_a1())),
                ],
                f,
            );
        } else {
            w.leaf("f", &[], f);
        }
    }
    if kind == "inlineStr" {
        w.open("is", &[]);
        w.leaf("t", &[("xml:space", "preserve")], &value_text(&value));
        w.close("is");
    } else if value != Value::Empty {
        let text = match value {
            Value::Bool(v) => bit(v).into(),
            _ => value_text(&value),
        };
        w.leaf("v", &[], &text);
    }
    w.close("c");
}
