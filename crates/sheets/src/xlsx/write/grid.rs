use super::{Catalog, Package, Relations, Xml, bit, drawing, objects, print, rules, styles::argb};
use crate::{
    BorderPatch, CellRef, Change, Error, Range, SheetLayout, Value, Workbook,
    formula::Place,
    objects::value_text,
    range_a1,
    sheet::Sheet,
    xlsx::{NS, Omissions, styles::Style},
};
use std::collections::{BTreeMap, BTreeSet};
use usual_ooxml::xml::{REL, Writer};

fn style(sheet: &Sheet, at: CellRef) -> Style {
    let edge = |b: Option<&crate::Border>| b.cloned().map_or(Change::Keep, Change::Set);
    Style {
        format: sheet.formats.get(at).cloned().unwrap_or_default(),
        borders: BorderPatch {
            top: edge(sheet.horizontal.get(at)),
            left: edge(sheet.vertical.get(at)),
            bottom: edge(sheet.horizontal.get(CellRef {
                row: at.row + 1,
                ..at
            })),
            right: edge(sheet.vertical.get(CellRef {
                col: at.col + 1,
                ..at
            })),
            ..BorderPatch::default()
        },
    }
}

pub(super) fn sheet(
    book: &Workbook,
    index: usize,
    package: &mut Package,
    rels: &mut Relations,
    catalog: &mut Catalog,
    omitted: &mut Omissions,
) -> Result<Vec<u8>, Error> {
    let sheet = &book.sheets[index];
    let mut xml = Writer::new();
    xml.open("worksheet", &[("xmlns", NS), ("xmlns:r", REL)]);
    note_omissions(sheet, omitted);
    settings(&mut xml, sheet);
    sheet_data(&mut xml, book, index, catalog, omitted);
    crate::xlsx::protection::write(&mut xml, &sheet.protection);
    objects::filter(&mut xml, book, sheet, omitted);
    if !sheet.merges.is_empty() {
        xml.open("mergeCells", &[("count", &sheet.merges.len().to_string())]);
        for r in &sheet.merges {
            xml.empty("mergeCell", &[("ref", &range_a1(*r))]);
        }
        xml.close("mergeCells");
    }
    rules::write(&mut xml, book, sheet, index, catalog, omitted);
    objects::links(&mut xml, sheet, rels);
    print::write(&mut xml, sheet);
    drawing::write(&mut xml, book, index, package, rels, omitted)?;
    super::comments::threads(sheet, index, package, rels);
    objects::notes(&mut xml, sheet, index, package, rels);
    objects::tables(&mut xml, book, sheet, package, rels, omitted)?;
    rules::bar_extensions(&mut xml, sheet, index);
    xml.close("worksheet");
    Ok(xml.finish())
}
const MAX_BLANK_CELLS: u64 = 4_000_000;

// A huge compact region can require billions of explicit c elements in SpreadsheetML.
fn include(cells: &mut BTreeSet<CellRef>, r: Range, omitted: &mut Omissions) {
    if u64::from(r.end_row - r.start_row + 1) * u64::from(r.end_col - r.start_col + 1)
        > MAX_BLANK_CELLS
    {
        omitted.insert("formatting on blank cells in oversized rectangular ranges".into());
        return;
    }
    for row in r.start_row..=r.end_row {
        for col in r.start_col..=r.end_col {
            cells.insert(CellRef { row, col });
        }
    }
}
fn cell(
    xml: &mut Writer,
    book: &Workbook,
    index: usize,
    at: CellRef,
    input: Option<&str>,
    catalog: &mut Catalog,
) {
    let sheet = &book.sheets[index];
    let id = catalog.index(style(sheet, at));
    let place = Place { sheet: index, at };
    let value = input.map_or_else(
        || book.formulas.spilled(place).unwrap_or(Value::Empty),
        |v| book.formulas.value(place, v),
    );
    // A formula naming a document's anchor is its value: Excel cannot read the link.
    let formula = input
        .and_then(|v| v.strip_prefix('='))
        .filter(|_| !book.formulas.names_links(place));
    let kind = match value {
        Value::Bool(_) => "b",
        Value::Error(_) => "e",
        Value::Text(_) if formula.is_some() => "str",
        Value::Text(_) => "inlineStr",
        _ => "n",
    };
    let reference = at.to_a1();
    let style = id.to_string();
    // Only a formula's cell can spill.
    let spill = formula.and_then(|_| book.formulas.spill_last(place));
    let attrs = [
        ("r", reference.as_str()),
        ("s", &style),
        ("t", kind),
        ("cm", "1"),
    ];
    xml.open("c", if spill.is_some() { &attrs } else { &attrs[..3] });
    if let Some(f) = formula {
        let f = crate::xlsx::grid::excel_formula(f);
        if let Some(end) = spill {
            xml.leaf(
                "f",
                &[
                    ("t", "array"),
                    ("ref", &format!("{reference}:{}", end.to_a1())),
                ],
                &f,
            );
        } else {
            xml.leaf("f", &[], &f);
        }
    }
    if kind == "inlineStr" {
        xml.open("is", &[]);
        xml.leaf("t", &[("xml:space", "preserve")], &value_text(&value));
        xml.close("is");
    } else if value != Value::Empty {
        let text = match value {
            Value::Bool(v) => bit(v).into(),
            _ => value_text(&value),
        };
        xml.leaf("v", &[], &text);
    }
    xml.close("c");
}

fn settings(xml: &mut Writer, sheet: &Sheet) {
    xml.open("sheetPr", &[]);
    if let Some(color) = &sheet.color {
        xml.empty("tabColor", &[("rgb", &argb(color))]);
    }
    if print::fit(sheet.page_layout.setup.scale).is_some() {
        xml.empty("pageSetUpPr", &[("fitToPage", "1")]);
    }
    xml.close("sheetPr");
    xml.open("sheetViews", &[]);
    xml.open(
        "sheetView",
        &[
            ("workbookViewId", "0"),
            ("rightToLeft", bit(sheet.page_layout.right_to_left)),
            ("showGridLines", bit(sheet.view.gridlines)),
            ("zoomScale", &sheet.view.zoom.to_string()),
        ],
    );
    let (row, col) = (sheet.rows.frozen, sheet.columns.frozen);
    if row + col > 0 {
        xml.empty(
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
    xml.close("sheetView");
    xml.close("sheetViews");
}

fn rows(
    xml: &mut Writer,
    book: &Workbook,
    index: usize,
    catalog: &mut Catalog,
    cells: BTreeSet<CellRef>,
    dimensions: (&[crate::RowLayout], Option<u32>),
    row_styles: &[(Range, usize)],
) {
    let (dimensions, default_height) = dimensions;
    let sheet = &book.sheets[index];
    let mut rows: BTreeSet<u32> = cells.iter().map(|at| at.row).collect();
    for g in &sheet.outlines {
        if g.axis == crate::DataAxis::Rows {
            rows.extend(g.start..=g.end);
        }
    }
    for r in dimensions {
        rows.extend(r.row..=r.end.unwrap_or(r.row));
    }
    for (r, _) in row_styles {
        rows.extend(r.start_row..=r.end_row);
    }
    xml.open("sheetData", &[]);
    let mut cells = cells.into_iter().peekable();
    // Every input's cell is among `cells`, both in order: walk the inputs alongside them.
    let mut inputs = sheet.cells.iter().peekable();
    for row in rows {
        let mut a = vec![("r", (row + 1).to_string())];
        let level = crate::xlsx::outline::level(sheet, crate::DataAxis::Rows, row);
        if level > 0 {
            a.push(("outlineLevel", level.to_string()));
        }
        let pos = dimensions.partition_point(|r| r.end.unwrap_or(r.row) < row);
        let dim = dimensions.get(pos).filter(|r| r.row <= row);
        if let Some(ht) = dim.and_then(|r| r.height).or(default_height) {
            a.push(("ht", (f64::from(ht) * 0.75).to_string()));
            a.push((
                "customHeight",
                bit(dim.is_none_or(|r| r.automatic != Some(true))).into(),
            ));
        }
        if dim.is_some_and(|r| r.hidden == Some(true)) {
            a.push(("hidden", "1".into()));
        }
        if let Some((_, idx)) = row_styles
            .iter()
            .find(|(r, _)| (r.start_row..=r.end_row).contains(&row))
        {
            a.push(("s", idx.to_string()));
            a.push(("customFormat", "1".into()));
        }
        xml.open_attrs("row", &a);
        while let Some(at) = cells.next_if(|at| at.row == row) {
            while inputs.next_if(|(input_at, _)| **input_at < at).is_some() {}
            let input = inputs.next_if(|(input_at, _)| **input_at == at);
            cell(
                xml,
                book,
                index,
                at,
                input.map(|(_, input)| input.as_str()),
                catalog,
            );
        }
        xml.close("row");
    }
    xml.close("sheetData");
}

fn note_omissions(sheet: &Sheet, omitted: &mut Omissions) {
    if !sheet.objects.insert.pivots.is_empty() {
        omitted.insert("pivot tables".into());
    }
    if !sheet.objects.insert.slicers.is_empty() {
        omitted.insert("slicers".into());
    }
    if sheet.objects.tables.iter().any(|table| {
        table
            .columns
            .iter()
            .any(|c| c.column_type != crate::ColumnType::Auto)
    }) {
        omitted.insert("typed table columns".into());
    }
    if sheet
        .objects
        .tables
        .iter()
        .any(|table| table.style.color.is_some())
    {
        omitted.insert("custom table colours".into());
    }
    if sheet
        .objects
        .comments
        .iter()
        .flat_map(|c| &c.messages)
        .any(|m| m.edited_at.is_some())
    {
        omitted.insert("comment edit timestamps".into());
    }
}

/// Use the terminal dimension as a worksheet default when overrides cover the whole axis.
fn full_axis_default(
    mut dims: impl Iterator<Item = (u32, u32, Option<u32>)>,
    count: u32,
) -> Option<u32> {
    let (end, size) = dims.try_fold((0, None), |(next, _), (start, end, size)| {
        (start == next && size.is_some()).then_some((end + 1, size))
    })?;
    (end == count).then_some(size).flatten()
}

fn worksheet_dimensions(xml: &mut Writer, layout: &mut SheetLayout, digit: f64) -> Option<u32> {
    let row = full_axis_default(
        layout
            .rows
            .iter()
            .map(|r| (r.row, r.end.unwrap_or(r.row), r.height)),
        layout.row_count,
    );
    let col = full_axis_default(
        layout
            .columns
            .iter()
            .map(|c| (c.col, c.end.unwrap_or(c.col), c.width)),
        layout.column_count,
    );
    let mut attrs = vec![(
        "defaultRowHeight",
        (f64::from(row.unwrap_or(20)) * 0.75).to_string(),
    )];
    // Widths count digits of the Normal style's font; without a default width, Excel's own
    // depends on that font too, so it is written unless the font is Calibri's.
    if col.is_none() && (digit - 7.).abs() > f64::EPSILON {
        attrs.push(("defaultColWidth", (64. / digit).to_string()));
    }
    if let Some(width) = col {
        attrs.push(("defaultColWidth", (f64::from(width) / digit).to_string()));
        for c in &mut layout.columns {
            if c.width == col {
                c.width = None;
            }
        }
        layout
            .columns
            .retain(|c| c.width.is_some() || c.hidden == Some(true));
    }
    if row.is_some() {
        attrs.push(("customHeight", "1".into()));
        for r in &mut layout.rows {
            if r.height == row && r.automatic != Some(true) {
                r.height = None;
            }
        }
        layout
            .rows
            .retain(|r| r.height.is_some() || r.hidden == Some(true));
    }
    xml.empty_attrs("sheetFormatPr", &attrs);
    row
}

fn sheet_data(
    xml: &mut Writer,
    book: &Workbook,
    index: usize,
    catalog: &mut Catalog,
    omitted: &mut Omissions,
) {
    let sheet = &book.sheets[index];
    let mut layout = sheet.layout();
    let digit = crate::xlsx::styles::digit_width(book.xlsx_default_font.as_ref());
    let default_height = worksheet_dimensions(xml, &mut layout, digit);
    let mut cells: BTreeSet<_> = sheet.cells.keys().copied().collect();
    cells.extend(
        book.formulas
            .spilled_cells(index)
            .into_iter()
            .map(|(at, _)| at),
    );
    let mut columns = Columns::new();
    for dim in layout.columns {
        for c in dim.col..=dim.end.unwrap_or(dim.col) {
            columns.insert(c, (dim.width, dim.hidden.unwrap_or(false), None));
        }
    }
    for group in &sheet.outlines {
        if group.axis == crate::DataAxis::Columns {
            for col in group.start..=group.end {
                columns.entry(col).or_insert((None, false, None));
            }
        }
    }
    let mut row_styles = Vec::new();
    for r in &sheet.formats.0 {
        let prefix = r.range.start_row;
        if r.range.end_row == crate::MAX_ROWS - 1
            && prefix <= crate::MAX_ROWS / 2
            && u64::from(prefix) * u64::from(r.range.end_col - r.range.start_col + 1)
                <= MAX_BLANK_CELLS
        {
            // Putting the bottom run on the column is much smaller. The rows above
            // it explicitly write their own styles, including the default style.
            if prefix > 0 {
                include(
                    &mut cells,
                    Range {
                        start_row: 0,
                        end_row: prefix - 1,
                        ..r.range
                    },
                    omitted,
                );
            }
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
            include(&mut cells, r.range, omitted);
        }
    }
    for lines in [&sheet.horizontal, &sheet.vertical] {
        for region in &lines.0 {
            let mut r = region.range;
            r.start_row = r.start_row.min(crate::MAX_ROWS - 1);
            r.end_row = r.end_row.min(crate::MAX_ROWS - 1);
            r.start_col = r.start_col.min(crate::MAX_COLS - 1);
            r.end_col = r.end_col.min(crate::MAX_COLS - 1);
            include(&mut cells, r, omitted);
        }
    }
    write_columns(xml, sheet, columns, digit);
    rows(
        xml,
        book,
        index,
        catalog,
        cells,
        (&layout.rows, default_height),
        &row_styles,
    );
}

type Columns = BTreeMap<u32, (Option<u32>, bool, Option<usize>)>;

fn write_columns(xml: &mut Writer, sheet: &Sheet, columns: Columns, digit: f64) {
    if !columns.is_empty() {
        xml.open("cols", &[]);
        for (col, (width, hidden, style)) in columns {
            let n = (col + 1).to_string();
            let mut a = vec![("min", n.clone()), ("max", n)];
            let level = crate::xlsx::outline::level(sheet, crate::DataAxis::Columns, col);
            if level > 0 {
                a.push(("outlineLevel", level.to_string()));
            }
            if hidden {
                a.push(("hidden", "1".into()));
            }
            if let Some(v) = width {
                a.push(("width", (f64::from(v) / digit).to_string()));
                a.push(("customWidth", "1".into()));
            }
            if let Some(v) = style {
                a.push(("style", v.to_string()));
            }
            xml.empty_attrs("col", &a);
        }
        xml.close("cols");
    }
}
