use super::{Omissions, SpreadsheetElement, rich_text};
use crate::{
    CellRef, Error, MergeHow, Range, Value,
    layout::{Axis, AxisEdit},
    parse_range,
    sheet::Sheet,
    translate_formula,
};
use std::collections::BTreeMap;
use usual_ooxml::xml::Element;

pub(super) fn read(
    sheet: &mut Sheet,
    style_table: &mut crate::style_table::StyleTable,
    root: &Element,
    strings: &[String],
    styles: &super::styles::Styles,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    read_layout(sheet, style_table, root, styles, omitted)?;
    let mut caches = BTreeMap::new();
    let mut masters = BTreeMap::new();
    let mut followers = Vec::new();
    let mut arrays = Vec::<Range>::new();
    let mut next_row = 0;
    let mut cell_styles = CellStyles::default();
    for row in root
        .child_s("sheetData")
        .into_iter()
        .flat_map(|data| data.children_s("row"))
    {
        let index = row
            .a("r")
            .and_then(|v| v.parse::<u32>().ok())
            .and_then(|v| v.checked_sub(1))
            .unwrap_or(next_row);
        CellRef::new(index, 0)?;
        next_row = index + 1;
        dimension(&mut sheet.rows, index, index, row, "ht", 4. / 3.)?;
        if let Some(style) = row
            .a("s")
            .and_then(|v| v.parse::<usize>().ok())
            .and_then(|i| styles.cells.get(i))
        {
            sheet.set_format(
                style_table,
                Range {
                    start_row: index,
                    end_row: index,
                    start_col: 0,
                    end_col: crate::MAX_COLS - 1,
                },
                style.format.clone().into(),
            )?;
        }
        let mut col = 0;
        for c in row.children_s("c") {
            let at = match c.a("r") {
                Some(r) => CellRef::from_a1(r)?,
                None => CellRef::new(index, col)?,
            };
            col = at.col + 1;
            cell_styles.read(sheet, at, c, styles)?;
            let value = c.child_s("v").map(Element::text).unwrap_or_default();
            let input = if let Some(f) = c.child_s("f") {
                cache(c, &value, at, &mut caches);
                let expression = f.text();
                let formula = format!("={}", formula_text(&expression));
                match f.a("t") {
                    Some("shared") => {
                        let si = f.a("si").unwrap_or("");
                        if expression.is_empty() {
                            followers.push((at, si.to_owned()));
                            continue;
                        }
                        masters.insert(si.to_owned(), (at, formula.clone()));
                    }
                    Some("array") => {
                        if let Some(range) = f.a("ref").and_then(|s| parse_range(s).ok()) {
                            arrays.push(range);
                        }
                    }
                    Some("dataTable") => {
                        omitted.insert("what-if data tables".into());
                    }
                    _ => (),
                }
                formula
            } else if arrays.iter().any(|r| r.has(at)) {
                continue;
            } else {
                literal(c, value, strings, omitted)?
            };
            if input.chars().count() > crate::MAX_INPUT_LEN {
                omitted.insert("overlong cell input".into());
                continue;
            }
            sheet.set_cell(at, &input)?;
        }
    }
    cell_styles.apply(sheet, style_table, styles)?;
    shared_formulas(sheet, followers, &masters, omitted)?;
    sheet.cached = caches;
    for merge in root
        .child_s("mergeCells")
        .into_iter()
        .flat_map(|m| m.children_s("mergeCell"))
    {
        if let Some(range) = merge.a("ref") {
            sheet.merge(parse_range(range)?, MergeHow::All)?;
        }
    }
    Ok(())
}

fn text_input(text: &str) -> String {
    let (parsed, format) = crate::numfmt::entry(text.into(), None, 2000);
    if text.starts_with(['=', '\''])
        || format.is_some()
        || parsed != text
        || !matches!(Value::parse(text), Some(Value::Text(_)))
    {
        format!("'{text}")
    } else {
        text.to_owned()
    }
}

pub(super) fn formula_text(text: &str) -> String {
    rewrite_formula(text, false)
}

pub(super) fn excel_formula(text: &str) -> String {
    rewrite_formula(text, true)
}

fn prefix(token: &str) -> &'static str {
    match token.to_ascii_uppercase().as_str() {
        "FILTER" | "SORT" => "_xlfn._xlws.",
        "SEQUENCE" | "SORTBY" | "UNIQUE" | "RANDARRAY" | "XLOOKUP" | "XMATCH" | "LET"
        | "LAMBDA" | "BYROW" | "BYCOL" | "MAKEARRAY" | "MAP" | "REDUCE" | "SCAN" | "ISOMITTED"
        | "TAKE" | "DROP" | "TOCOL" | "TOROW" | "HSTACK" | "VSTACK" | "CHOOSECOLS"
        | "CHOOSEROWS" | "EXPAND" | "WRAPROWS" | "WRAPCOLS" | "TEXTSPLIT" | "TEXTBEFORE"
        | "TEXTAFTER" | "IFS" | "SWITCH" | "CONCAT" | "TEXTJOIN" | "MAXIFS" | "MINIFS" | "IFNA"
        | "FORMULATEXT" | "ISFORMULA" | "SHEET" | "SHEETS" | "ISOWEEKNUM" | "TRIMRANGE"
        | "GROUPBY" | "PIVOTBY" | "PERCENTOF" | "ARRAYTOTEXT" | "VALUETOTEXT" | "REGEXTEST"
        | "REGEXEXTRACT" | "REGEXREPLACE" | "UNICODE" | "UNICHAR" | "NUMBERVALUE" | "AGGREGATE"
        | "ACOT" | "ACOTH" | "COT" | "COTH" | "CSC" | "CSCH" | "SEC" | "SECH" | "ARABIC"
        | "BASE" | "COMBINA" | "DECIMAL" | "MUNIT" | "GAMMA" | "PHI" | "GAUSS" | "PERMUTATIONA"
        | "RRI" | "PDURATION" | "DAYS" | "XOR" | "DBCS" | "BITAND" | "BITLSHIFT" | "BITOR"
        | "BITRSHIFT" | "BITXOR" | "IMCOSH" | "IMCOT" | "IMCSC" | "IMCSCH" | "IMSEC" | "IMSECH"
        | "IMSINH" | "IMTAN" => "_xlfn.",
        // The dotted statistical and math names supersede older compatibility functions.
        n if n.contains('.')
            && n != "ERROR.TYPE"
            && !n.starts_with('_')
            && crate::formula::catalogued(n) =>
        {
            "_xlfn."
        }
        _ => "",
    }
}

fn rewrite_formula(text: &str, exporting: bool) -> String {
    let mut depth = 0usize;
    let mut bindings: Vec<(usize, &str)> = Vec::new();
    let mut out = String::with_capacity(text.len());
    let mut quote = None;
    let mut brackets = 0usize;
    let mut chars = text.char_indices().peekable();
    while let Some((i, ch)) = chars.next() {
        if quote.is_none() && brackets == 0 && (ch.is_ascii_alphabetic() || ch == '_') {
            let end = loop {
                match chars.peek() {
                    Some((_, c)) if c.is_ascii_alphanumeric() || matches!(c, '_' | '.') => {
                        chars.next();
                    }
                    Some((end, _)) => break *end,
                    None => break text.len(),
                }
            };
            let token = &text[i..end];
            if exporting {
                if bindings
                    .iter()
                    .rev()
                    .any(|(_, name)| name.eq_ignore_ascii_case(token))
                    && !text[end..].starts_with(['!', '['])
                {
                    out.push_str("_xlpm.");
                } else if let Some(args) = text[end..].strip_prefix('(') {
                    out.push_str(prefix(token));
                    if token.eq_ignore_ascii_case("LAMBDA") {
                        // Each formal parameter is a single name followed by a comma.
                        // Stop at the body, whose first expression need not be a name.
                        for candidate in args.split_inclusive(',') {
                            let Some(name) = candidate.strip_suffix(',').map(str::trim) else {
                                break;
                            };
                            if name.is_empty()
                                || !name
                                    .chars()
                                    .all(|c| c.is_alphanumeric() || matches!(c, '_' | '.'))
                            {
                                break;
                            }
                            bindings.push((depth + 1, name));
                        }
                    }
                }
                out.push_str(token);
            } else {
                let token = token.strip_prefix("_xlfn.").unwrap_or(token);
                let token = token.strip_prefix("_xlws.").unwrap_or(token);
                out.push_str(token.strip_prefix("_xlpm.").unwrap_or(token));
            }
            continue;
        }
        if quote.is_none() && brackets == 0 {
            if ch == '(' {
                depth += 1;
            }
            if ch == ')' {
                while bindings.last().is_some_and(|(at, _)| *at == depth) {
                    bindings.pop();
                }
                depth = depth.saturating_sub(1);
            }
        }
        if quote.is_none() && ch == '[' {
            brackets += 1;
        }
        if quote.is_none() && ch == ']' {
            brackets = brackets.saturating_sub(1);
        }
        if brackets == 0 && matches!(ch, '"' | '\'') {
            if quote == Some(ch) {
                quote = None;
            } else if quote.is_none() {
                quote = Some(ch);
            }
        }
        out.push(ch);
    }
    out
}

pub(super) fn rgb(el: &Element) -> Option<String> {
    let raw = el.a("rgb")?;
    let raw = if raw.len() == 8 { raw.get(2..)? } else { raw };
    (raw.len() == 6 && raw.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| format!("#{}", raw.to_ascii_lowercase()))
}

#[allow(clippy::cast_sign_loss)]
fn pixels(el: &Element, attr: &str, scale: f64) -> Option<u32> {
    el.a(attr)
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|s| s.is_finite() && *s > 0.)
        .map(|size| (size * scale).round().clamp(2., 2000.) as u32)
}

fn dimension(
    axis: &mut Axis,
    start: u32,
    end: u32,
    el: &Element,
    attr: &str,
    scale: f64,
) -> Result<(), Error> {
    if let Some(size) = pixels(el, attr, scale) {
        let edit = if attr == "ht" && matches!(el.a("customHeight"), Some("0" | "false")) {
            AxisEdit::ImportedSize(size)
        } else {
            AxisEdit::Resize(size)
        };
        axis.edit(start, end, axis.count, edit)?;
    }
    if el.flag("hidden") {
        axis.edit(start, end, axis.count, AxisEdit::Hide)?;
    }
    Ok(())
}

fn read_layout(
    sheet: &mut Sheet,
    style_table: &mut crate::style_table::StyleTable,
    root: &Element,
    styles: &super::styles::Styles,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    if let Some(color) = root
        .child_s("sheetPr")
        .and_then(|el| el.child_s("tabColor"))
    {
        sheet.color = rgb(color);
        if sheet.color.is_none() {
            omitted.insert("theme or indexed tab colour".into());
        }
    }
    if let Some(view) = root
        .child_s("sheetViews")
        .and_then(|v| v.child_s("sheetView"))
    {
        sheet.page_layout.right_to_left = view.flag("rightToLeft");
        sheet.view.gridlines = !matches!(view.a("showGridLines"), Some("0" | "false"));
        sheet.view.zoom = view
            .a("zoomScale")
            .and_then(|s| s.parse().ok())
            .filter(|n| (10..=400).contains(n))
            .unwrap_or(100);
        if let Some(pane) = view.child_s("pane") {
            if matches!(pane.a("state"), Some("frozen" | "frozenSplit")) {
                let split = |name| pane.a(name).and_then(|n| n.parse().ok()).unwrap_or(0);
                if sheet.freeze(split("ySplit"), split("xSplit")).is_err() {
                    omitted.insert("freeze beyond the supported grid".into());
                }
            } else {
                omitted.insert("split panes".into());
            }
        }
    }
    // Column widths count digits of the Normal style's font.
    let digit = styles.digit_width();
    let format = root.child_s("sheetFormatPr");
    if let Some(size) = format
        .and_then(|f| pixels(f, "defaultRowHeight", 4. / 3.))
        .filter(|&size| size != 20)
    {
        let rows = &mut sheet.rows;
        rows.edit(0, rows.count - 1, rows.count, AxisEdit::Resize(size))?;
    }
    // Without its own default width, a column is eight digits and its padding wide, rounded up
    // to a multiple of eight pixels.
    let base = format
        .and_then(|f| f.a("baseColWidth"))
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|n| n.is_finite() && (0. ..=255.).contains(n))
        .unwrap_or(8.);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let base = ((base * digit + 5.) / 8.).ceil() as u32 * 8;
    let width = format
        .and_then(|f| pixels(f, "defaultColWidth", digit))
        .unwrap_or(base);
    if width != 64 {
        let columns = &mut sheet.columns;
        columns.edit(0, columns.count - 1, columns.count, AxisEdit::Resize(width))?;
    }
    for col in root
        .child_s("cols")
        .into_iter()
        .flat_map(|el| el.children_s("col"))
    {
        let index = |name| {
            col.a(name)
                .and_then(|v| v.parse::<u32>().ok())
                .and_then(|n| n.checked_sub(1))
        };
        if let (Some(start), Some(end)) = (index("min"), index("max")) {
            if let Some(style) = col
                .a("style")
                .and_then(|v| v.parse::<usize>().ok())
                .and_then(|i| styles.cells.get(i))
            {
                sheet.set_format(
                    style_table,
                    Range {
                        start_row: 0,
                        end_row: crate::MAX_ROWS - 1,
                        start_col: start,
                        end_col: end,
                    },
                    style.format.clone().into(),
                )?;
            }
            dimension(&mut sheet.columns, start, end, col, "width", digit)?;
        }
    }
    Ok(())
}

/// Join repeated explicit styles before applying them to inherited column and row styles.
#[derive(Default)]
struct CellStyles {
    horizontal: Option<(Range, usize)>,
    vertical: BTreeMap<(u32, u32, usize), Range>,
    finished: Vec<(Range, usize)>,
    /// The weight of the line each cell put on an edge (horizontal or not, row, column).
    edges: std::collections::HashMap<(bool, u32, u32), u8>,
}

impl CellStyles {
    fn read(
        &mut self,
        sheet: &mut Sheet,
        at: CellRef,
        c: &Element,
        styles: &super::styles::Styles,
    ) -> Result<(), Error> {
        if let Some(index) = c.a("s").and_then(|v| v.parse().ok())
            && let Some(style) = styles.cells.get(index)
        {
            let range = Range {
                start_row: at.row,
                end_row: at.row,
                start_col: at.col,
                end_col: at.col,
            };
            if let Some((run, prior)) = self.horizontal.as_mut()
                && *prior == index
                && run.start_row == at.row
                && run.end_col + 1 == at.col
            {
                run.end_col = at.col;
            } else {
                self.finish_run();
                self.horizontal = Some((range, index));
            }
            // Border edges can be shared by cells with different styles: Excel draws the
            // heavier of the two lines, or the later cell's when they weigh the same.
            if style.borders != crate::BorderPatch::default() {
                let mut borders = style.borders.clone();
                for (side, key) in [
                    (&mut borders.top, (true, at.row, at.col)),
                    (&mut borders.bottom, (true, at.row + 1, at.col)),
                    (&mut borders.left, (false, at.row, at.col)),
                    (&mut borders.right, (false, at.row, at.col + 1)),
                ] {
                    if let crate::Change::Set(line) = side {
                        let weight = line.style.excel_weight();
                        match self.edges.get(&key) {
                            Some(&drawn) if drawn > weight => *side = crate::Change::Keep,
                            _ => {
                                self.edges.insert(key, weight);
                            }
                        }
                    }
                }
                sheet.set_borders(range, borders)?;
            }
        }
        Ok(())
    }

    fn finish_run(&mut self) {
        if let Some((run, index)) = self.horizontal.take() {
            let key = (run.start_col, run.end_col, index);
            if let Some(prior) = self.vertical.get_mut(&key)
                && prior.end_row + 1 == run.start_row
            {
                prior.end_row = run.end_row;
            } else if let Some(prior) = self.vertical.insert(key, run) {
                self.finished.push((prior, index));
            }
        }
    }

    fn apply(
        mut self,
        sheet: &mut Sheet,
        style_table: &mut crate::style_table::StyleTable,
        styles: &super::styles::Styles,
    ) -> Result<(), Error> {
        self.finish_run();
        self.finished.extend(
            self.vertical
                .into_iter()
                .map(|((_, _, index), run)| (run, index)),
        );
        usual_base::sort::sort_by_key(&mut self.finished, |&(run, _)| run);
        for (run, index) in self.finished {
            // An explicit XF replaces the format inherited from a row or column.
            sheet.clear_format(style_table, run, false)?;
            let mut format: crate::FormatPatch = styles.cells[index].format.clone().into();
            if styles.using_default_font.contains(&index) {
                format.fill_missing(&styles.default_font.clone().into());
            }
            sheet.set_format(style_table, run, format)?;
        }
        Ok(())
    }
}

fn literal(
    c: &Element,
    value: String,
    strings: &[String],
    omitted: &mut Omissions,
) -> Result<String, Error> {
    Ok(match c.a("t") {
        Some("s") => {
            let text = value
                .parse::<usize>()
                .ok()
                .and_then(|i| strings.get(i))
                .ok_or_else(|| Error::InvalidFile("invalid shared string index".into()))?;
            text_input(text)
        }
        Some("inlineStr") => c
            .child_s("is")
            .map_or_else(String::new, |is| text_input(&rich_text(is, omitted))),
        Some("str") => text_input(&value),
        Some("b") => if matches!(value.as_str(), "1" | "true") {
            "TRUE"
        } else {
            "FALSE"
        }
        .into(),
        Some("e") => format!("={value}"),
        _ => value,
    })
}

fn cache(c: &Element, value: &str, at: CellRef, caches: &mut BTreeMap<CellRef, Value>) {
    if c.child_s("v").is_some() {
        let cache = match c.a("t") {
            Some("b") => Some(Value::Bool(matches!(value, "1" | "true"))),
            Some("str") => Some(Value::Text(std::sync::Arc::from(value))),
            Some("e") => match value {
                "#NULL!" => Some(crate::FormulaError::Null),
                "#DIV/0!" => Some(crate::FormulaError::DivideByZero),
                "#VALUE!" | "#ERROR!" => Some(crate::FormulaError::Value),
                "#REF!" => Some(crate::FormulaError::Reference),
                "#NAME?" => Some(crate::FormulaError::Name),
                "#N/A" => Some(crate::FormulaError::NotAvailable),
                "#NUM!" => Some(crate::FormulaError::Number),
                "#SPILL!" => Some(crate::FormulaError::Spill),
                "#CALC!" => Some(crate::FormulaError::Calc),
                _ => None,
            }
            .map(Value::Error),
            _ => value
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite())
                .map(Value::Number),
        };
        if let Some(v) = cache {
            caches.insert(at, v);
        }
    }
}

fn shared_formulas(
    sheet: &mut Sheet,
    followers: Vec<(CellRef, String)>,
    masters: &BTreeMap<String, (CellRef, String)>,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    for (at, si) in followers {
        if let Some((master, formula)) = masters.get(&si) {
            sheet.set_cell(
                at,
                &translate_formula(
                    formula,
                    i64::from(at.row) - i64::from(master.row),
                    i64::from(at.col) - i64::from(master.col),
                ),
            )?;
        } else {
            omitted.insert("shared formula with a missing master".into());
        }
    }
    Ok(())
}
