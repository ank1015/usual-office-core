use super::{Catalog, Package, Relations, Xml, bit, drawing, objects, print, rules, styles::argb};
use crate::{
    CellRef, Error, Range, SheetLayout, Value, Workbook,
    cell_store::CellVal,
    formula::Place,
    objects::value_text,
    range_a1,
    sheet::Sheet,
    xlsx::{NS, Omissions},
};
use std::collections::{BTreeMap, BTreeSet};
use usual_ooxml::xml::{REL, Writer};

fn cell_style_index(book: &Workbook, sheet: &Sheet, at: CellRef, catalog: &mut Catalog) -> usize {
    let style_id = sheet.formats.get(at).copied();
    if sheet.horizontal.is_empty() && sheet.vertical.is_empty() {
        return catalog.index_unbordered(style_id, &book.styles);
    }
    let top = sheet.horizontal.get(at);
    let left = sheet.vertical.get(at);
    let bottom = sheet.horizontal.get(CellRef {
        row: at.row + 1,
        ..at
    });
    let right = sheet.vertical.get(CellRef {
        col: at.col + 1,
        ..at
    });
    catalog.index_cell(style_id, top, bottom, left, right, &book.styles)
}

#[inline]
fn write_a1_buf(at: CellRef, buf: &mut [u8; 16]) -> &str {
    let mut n = at.col + 1;
    let mut col_tmp = [0u8; 4];
    let mut ci = 4;
    while n > 0 {
        ci -= 1;
        let rem = (n - 1) % 26;
        col_tmp[ci] = b'A' + rem as u8;
        n = (n - 1) / 26;
    }
    let col_len = 4 - ci;
    buf[..col_len].copy_from_slice(&col_tmp[ci..]);
    let mut r = at.row + 1;
    let mut row_tmp = [0u8; 10];
    let mut ri = 10;
    while r > 0 {
        ri -= 1;
        row_tmp[ri] = b'0' + (r % 10) as u8;
        r /= 10;
    }
    let row_len = 10 - ri;
    buf[col_len..col_len + row_len].copy_from_slice(&row_tmp[ri..]);
    std::str::from_utf8(&buf[..col_len + row_len]).expect("A1 is ASCII")
}

#[inline]
fn write_usize_buf(mut n: usize, buf: &mut [u8; 20]) -> &str {
    if n == 0 {
        return "0";
    }
    let mut i = buf.len();
    while n > 0 {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
    }
    std::str::from_utf8(&buf[i..]).expect("digits are ASCII")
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
// Only blank cells (not already present in `sheet.cells`) need to be inserted into `extra`.
fn include_blank(extra: &mut BTreeSet<CellRef>, sheet: &Sheet, r: Range, omitted: &mut Omissions) {
    let total = u64::from(r.end_row - r.start_row + 1) * u64::from(r.end_col - r.start_col + 1);
    if total > MAX_BLANK_CELLS {
        omitted.insert("formatting on blank cells in oversized rectangular ranges".into());
        return;
    }
    let mut existing = sheet.cells.range(r).peekable();
    for row in r.start_row..=r.end_row {
        for col in r.start_col..=r.end_col {
            let at = CellRef { row, col };
            if existing.next_if(|&(c, _)| c == at).is_none() {
                extra.insert(at);
            }
        }
    }
}
fn cell(
    xml: &mut Writer,
    book: &Workbook,
    index: usize,
    at: CellRef,
    val: Option<CellVal>,
    catalog: &mut Catalog,
) {
    let sheet = &book.sheets[index];
    let id = cell_style_index(book, sheet, at, catalog);
    let place = Place { sheet: index, at };
    let (value, formula) = match val {
        Some(v) if v.is_formula() => {
            let value = book.formulas.formula_value(place);
            // A formula naming a document's anchor is its value: Excel cannot read the link.
            let formula = if book.formulas.names_links(place) {
                None
            } else {
                sheet.cells.formula_str(v).and_then(|s| s.strip_prefix('='))
            };
            (value, formula)
        }
        Some(v) => (sheet.cells.value_of(v), None),
        None => (book.formulas.spilled(place).unwrap_or(Value::Empty), None),
    };
    let kind = match value {
        Value::Bool(_) => "b",
        Value::Error(_) => "e",
        Value::Text(_) if formula.is_some() => "str",
        Value::Text(_) => "inlineStr",
        _ => "n",
    };
    let mut ref_buf = [0u8; 16];
    let reference = write_a1_buf(at, &mut ref_buf);
    let mut style_buf = [0u8; 20];
    let style = write_usize_buf(id, &mut style_buf);
    // Only a formula's cell can spill.
    let spill = formula.and_then(|_| book.formulas.spill_last(place));
    let attrs = [("r", reference), ("s", style), ("t", kind), ("cm", "1")];
    xml.open("c", if spill.is_some() { &attrs } else { &attrs[..3] });
    if let Some(f) = formula {
        let f = crate::xlsx::grid::excel_formula(f);
        if let Some(end) = spill {
            let mut end_buf = [0u8; 16];
            let end_ref = write_a1_buf(end, &mut end_buf);
            xml.leaf(
                "f",
                &[("t", "array"), ("ref", &format!("{reference}:{end_ref}"))],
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
    extra_cells: BTreeSet<CellRef>,
    dimensions: (&[crate::RowLayout], Option<u32>),
    row_styles: &[(Range, usize)],
) {
    let (dimensions, default_height) = dimensions;
    let sheet = &book.sheets[index];
    let mut meta_rows: BTreeSet<u32> = BTreeSet::new();
    for g in &sheet.outlines {
        if g.axis == crate::DataAxis::Rows {
            meta_rows.extend(g.start..=g.end);
        }
    }
    for r in dimensions {
        meta_rows.extend(r.row..=r.end.unwrap_or(r.row));
    }
    for (r, _) in row_styles {
        meta_rows.extend(r.start_row..=r.end_row);
    }
    xml.open("sheetData", &[]);
    let mut inputs = sheet.cells.iter().peekable();
    let mut extras = extra_cells.into_iter().peekable();
    let mut metas = meta_rows.into_iter().peekable();
    let has_outlines = !sheet.outlines.is_empty();
    let has_dims = !dimensions.is_empty() || default_height.is_some();
    let has_row_styles = !row_styles.is_empty();
    let mut row_buf = [0u8; 20];
    loop {
        let next_row = [
            inputs.peek().map(|(at, _)| at.row),
            extras.peek().map(|at| at.row),
            metas.peek().copied(),
        ]
        .into_iter()
        .flatten()
        .min();
        let Some(row) = next_row else {
            break;
        };
        while metas.next_if(|&r| r == row).is_some() {}
        if !has_outlines && !has_dims && !has_row_styles {
            let r_str = write_usize_buf((row + 1) as usize, &mut row_buf);
            xml.open("row", &[("r", r_str)]);
        } else {
            let mut a = vec![("r", (row + 1).to_string())];
            if has_outlines {
                let level = crate::xlsx::outline::level(sheet, crate::DataAxis::Rows, row);
                if level > 0 {
                    a.push(("outlineLevel", level.to_string()));
                }
            }
            if has_dims {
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
            }
            if has_row_styles
                && let Some((_, idx)) = row_styles
                    .iter()
                    .find(|(r, _)| (r.start_row..=r.end_row).contains(&row))
            {
                a.push(("s", idx.to_string()));
                a.push(("customFormat", "1".into()));
            }
            xml.open_attrs("row", &a);
        }
        loop {
            let in_c = inputs
                .peek()
                .filter(|(at, _)| at.row == row)
                .map(|(at, _)| at.col);
            let ex_c = extras.peek().filter(|at| at.row == row).map(|at| at.col);
            match (in_c, ex_c) {
                (Some(ic), Some(ec)) if ic <= ec => {
                    let (at, val) = inputs.next().expect("peeked");
                    if ic == ec {
                        extras.next();
                    }
                    cell(xml, book, index, at, Some(val), catalog);
                }
                (Some(_), None) => {
                    let (at, val) = inputs.next().expect("peeked");
                    cell(xml, book, index, at, Some(val), catalog);
                }
                (_, Some(_)) => {
                    let at = extras.next().expect("peeked");
                    cell(xml, book, index, at, None, catalog);
                }
                (None, None) => break,
            }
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
    let mut extra_cells: BTreeSet<CellRef> = book
        .formulas
        .spilled_cells(index)
        .into_iter()
        .map(|(at, _)| at)
        .filter(|&at| !sheet.cells.contains_key(at))
        .collect();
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
    for r in sheet.formats.iter() {
        let prefix = r.range.start_row;
        if r.range.end_row == crate::MAX_ROWS - 1
            && prefix <= crate::MAX_ROWS / 2
            && u64::from(prefix) * u64::from(r.range.end_col - r.range.start_col + 1)
                <= MAX_BLANK_CELLS
        {
            // Putting the bottom run on the column is much smaller. The rows above
            // it explicitly write their own styles, including the default style.
            if prefix > 0 {
                include_blank(
                    &mut extra_cells,
                    sheet,
                    Range {
                        start_row: 0,
                        end_row: prefix - 1,
                        ..r.range
                    },
                    omitted,
                );
            }
            let style_idx = catalog.index_unbordered(Some(r.value), &book.styles);
            for c in r.range.start_col..=r.range.end_col {
                columns.entry(c).or_insert((None, false, None)).2 = Some(style_idx);
            }
        } else if r.range.start_col == 0 && r.range.end_col == crate::MAX_COLS - 1 {
            row_styles.push((
                r.range,
                catalog.index_unbordered(Some(r.value), &book.styles),
            ));
        } else {
            include_blank(&mut extra_cells, sheet, r.range, omitted);
        }
    }
    for lines in [&sheet.horizontal, &sheet.vertical] {
        for region in lines.iter() {
            let mut r = region.range;
            r.start_row = r.start_row.min(crate::MAX_ROWS - 1);
            r.end_row = r.end_row.min(crate::MAX_ROWS - 1);
            r.start_col = r.start_col.min(crate::MAX_COLS - 1);
            r.end_col = r.end_col.min(crate::MAX_COLS - 1);
            include_blank(&mut extra_cells, sheet, r, omitted);
        }
    }
    write_columns(xml, sheet, columns, digit);
    rows(
        xml,
        book,
        index,
        catalog,
        extra_cells,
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
